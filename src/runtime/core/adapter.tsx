import { isValidElement, cloneElement, Suspense } from 'react'
import type { ReactNode, ReactElement, ComponentType } from 'react'
import { RadixTree } from '../../engine/router/core/radix'
import { resolveConfig } from './config'
import { runMiddleware } from '../../features/middleware/adapter'
import type {
    Route,
    RouterConfig,
    PageParams,
    PageConfig,
    PageModule,
    RouteResult,
    Middleware,
    MiddlewareContext
} from '../../api/types/index'

type ModuleLoader = (path: string) => Promise<PageModule>

interface FlatRoute {
    path: string
    layouts: ReactElement[]
    layoutPaths: string[]
    pagePath?: string
    component?: ComponentType<{ params: PageParams }>
    errorElement?: ReactElement
    suspenseFallback?: ReactNode
    middleware?: Middleware[]
}

interface RouteHandlerData {
    route: FlatRoute
    paramNames: string[]
}

export class HedhopRouter {
    private tree = new RadixTree<RouteHandlerData>()

    constructor(
        private config: RouterConfig,
        private loader: ModuleLoader,
        private availableModules: string[]
    ) {
        this.initialize()
    }

    getConfig(): RouterConfig {
        return this.config
    }

    async match(rawPathname: string, options: { url?: string; request?: Request } = {}): Promise<RouteResult> {
        const pathname = this.sanitize(rawPathname)
        const match = this.tree.lookup(pathname)

        if (match) {
            return this.handleMatch(match, pathname, options)
        }

        return this.notFound(options.url)
    }

    private initialize() {
        if (this.config.debug) {
            console.log('[Hedhop Router] Initializing routes...')
        }

        const flatRoutes = this.flattenRoutes(
            this.config.routes,
            [],
            [],
            '',
            this.config.errorElement,
            this.config.fallback
        )

        for (const route of flatRoutes) {
            const paramNames: string[] = []
            let match: RegExpExecArray | null
            const paramRegex = /:([a-zA-Z0-9_]+)/g
            while ((match = paramRegex.exec(route.path)) !== null) {
                paramNames.push(match[1])
            }
            this.tree.insert(route.path, { route, paramNames })
        }

        if (this.config.debug) {
            const stats = this.tree.getStats()
            console.log(`[Hedhop Router] Routes: ${stats.routeCount}, Nodes: ${stats.nodeCount}`)
        }
    }

    private sanitize(pathname: string): string {
        return pathname
            .replace(/\0/g, '')
            .replace(/\/+/g, '/')
            .replace(/\.\.+/g, '')
            .replace(/^\/+/, '/') || '/'
    }

    private async handleMatch(
        match: { handler: RouteHandlerData; params: Record<string, string> },
        pathname: string,
        options: { url?: string; request?: Request }
    ): Promise<RouteResult> {
        const { route } = match.handler
        const params = match.params

        if (route.middleware?.length) {
            const ctx: MiddlewareContext = {
                pathname,
                params,
                url: options.url || pathname,
                request: options.request
            }
            const mwResult = await runMiddleware(route.middleware, ctx)

            if (mwResult.type === 'redirect') {
                return {
                    component: null,
                    config: {},
                    params,
                    redirect: {
                        path: mwResult.path,
                        status: mwResult.status || 302,
                        headers: mwResult.headers
                    }
                }
            }
            if (mwResult.type === 'rewrite') {
                return this.match(mwResult.path, options)
            }
        }

        try {
            return await this.loadPage(route, params, options.url)
        } catch (error) {
            return this.handleError(error, route)
        }
    }

    private async loadPage(
        route: FlatRoute,
        params: PageParams,
        url?: string
    ): Promise<RouteResult> {
        if (!route.pagePath) throw new Error(`route ${route.path} missing pagePath`)

        const pageModule = await this.loader(route.pagePath)
        const Component = pageModule.default
        let config: PageConfig = {}

        if (pageModule.config) {
            config = await resolveConfig(pageModule.config, params, url)
        }

        if (config.redirect) {
            return {
                component: null,
                config,
                params,
                redirect: {
                    path: config.redirect,
                    status: config.redirectStatus || 302
                }
            }
        }

        let content = (
            <Suspense fallback={route.suspenseFallback || this.config.fallback || <div>Loading...</div>}>
                <Component params={params} />
            </Suspense>
        )

        if (route.layoutPaths.length > 0) {
            for (let i = route.layoutPaths.length - 1; i >= 0; i--) {
                try {
                    const mod = await this.loader(route.layoutPaths[i])
                    const Layout = mod.default as unknown as ComponentType<{ children: ReactNode }>
                    content = <Layout>{content}</Layout>
                } catch (e) {
                    console.error(`[Hedhop] Failed to load layout ${route.layoutPaths[i]}`, e)
                }
            }
        }

        for (let i = route.layouts.length - 1; i >= 0; i--) {
            const layoutElement = route.layouts[i]
            if (isValidElement(layoutElement)) {
                content = cloneElement(layoutElement as ReactElement<{ children: ReactNode }>, {
                    children: content
                })
            }
        }

        return { component: content, config, params }
    }

    private handleError(error: unknown, route: FlatRoute): RouteResult {
        const errorElement = route.errorElement || this.config.errorElement
        const err = error instanceof Error ? error : new Error(String(error))

        return {
            component: <ErrorBoundaryFallback error={err} errorElement={errorElement} />,
            config: {},
            params: {}
        }
    }

    private async notFound(url?: string): Promise<RouteResult> {
        if (this.config.notFound) {
            try {
                const pageModule = await this.loader(this.config.notFound)
                const NotFoundComponent = pageModule.default
                let config: PageConfig = {}
                if (pageModule.config) {
                    config = await resolveConfig(pageModule.config, {}, url)
                }
                return {
                    component: <NotFoundComponent params={{}} />,
                    config: {
                        ...config,
                        meta: { ...config.meta, title: config.meta?.title || '404 - Not Found' }
                    },
                    params: {}
                }
            } catch { }
        }

        return {
            component: (
                <div style={{ padding: '2rem', textAlign: 'center' }}>
                    <h1>404 - Not Found</h1>
                </div>
            ),
            config: { meta: { title: '404 - Not Found' } },
            params: {}
        }
    }

    private flattenRoutes(
        items: Route[],
        parentLayouts: ReactElement[],
        parentLayoutPaths: string[],
        basePath: string,
        inheritedErrorElement?: ReactElement,
        inheritedFallback?: ReactNode,
        inheritedMiddleware: Middleware[] = []
    ): FlatRoute[] {
        const routes: FlatRoute[] = []

        for (const item of items) {
            const currentLayouts = [...parentLayouts]
            const currentLayoutPaths = [...parentLayoutPaths]

            if (item.element) currentLayouts.push(item.element)
            if (item.layout) currentLayoutPaths.push(item.layout)

            const errorElement = item.error || inheritedErrorElement
            const suspenseFallback = inheritedFallback
            const middleware = [...inheritedMiddleware, ...(item.middleware || [])]

            let currentPath = basePath
            if (item.path) {
                const cleanPath = item.path.startsWith('/') ? item.path : '/' + item.path
                if (basePath === '/' && cleanPath === '/') currentPath = '/'
                else if (basePath === '/') currentPath = cleanPath
                else currentPath = basePath + cleanPath
            }

            if (item.page) {
                routes.push({
                    path: currentPath || '/',
                    layouts: currentLayouts,
                    layoutPaths: currentLayoutPaths,
                    pagePath: item.page,
                    errorElement,
                    suspenseFallback,
                    middleware: middleware.length > 0 ? middleware : undefined
                })
            }

            if (item.mount) {
                const mounted = this.expandMountedRoutes(currentPath || '/', item.mount)
                routes.push(...this.flattenRoutes(
                    mounted,
                    currentLayouts,
                    currentLayoutPaths,
                    '',
                    errorElement,
                    suspenseFallback,
                    middleware
                ))
            }

            if (item.children) {
                routes.push(...this.flattenRoutes(
                    item.children,
                    currentLayouts,
                    currentLayoutPaths,
                    currentPath,
                    errorElement,
                    suspenseFallback,
                    middleware
                ))
            }
        }
        return routes
    }

    private expandMountedRoutes(basePath: string, mountDir: string): Route[] {
        const routes: Route[] = []
        const normalizedMountDir = mountDir.replace(/^@\//, '')
        const prefix = `/src/${normalizedMountDir.replace(/^\/+/, '')}`

        for (const modulePath of this.availableModules) {
            if (!modulePath.startsWith(prefix)) continue

            let relativePath = modulePath
                .slice(prefix.length)
                .replace(/\.tsx$/, '')
                .replace(/\/index$/, '')

            relativePath = relativePath.replace(/\[([^\]]+)\]/g, ':$1')

            const fullPath = basePath === '/'
                ? (relativePath || '/')
                : (relativePath ? basePath + relativePath : basePath)

            const pageAlias = '@/' + normalizedMountDir.replace(/^\/+/, '') +
                modulePath.slice(prefix.length).replace(/\.tsx$/, '')

            routes.push({ path: fullPath, page: pageAlias })
        }
        return routes
    }
}

function ErrorBoundaryFallback({ error, errorElement }: { error: Error; errorElement?: ReactElement }) {
    if (errorElement) {
        return cloneElement(errorElement as ReactElement<{ error?: Error }>, { error })
    }
    return (
        <div style={{ padding: '2rem', textAlign: 'center', color: '#dc2626' }}>
            <h1>Error</h1>
            <p>{error.message}</p>
        </div>
    )
}

let globalRouter: HedhopRouter | null = null
let globalLoader: ModuleLoader | null = null
let globalModules: string[] = []

export function setModuleLoader(loader: ModuleLoader): void {
    globalLoader = loader
}

export function setAvailableModules(modules: string[]): void {
    globalModules = modules
}

export function initRouter(config: RouterConfig): void {
    if (!globalLoader) throw new Error('setModuleLoader required before initRouter')
    globalRouter = new HedhopRouter(config, globalLoader, globalModules)
}

export function getRouterConfig(): RouterConfig | null {
    return globalRouter?.getConfig() || null
}

export async function matchRoute(
    pathname: string,
    options: { url?: string; request?: Request } = {}
): Promise<RouteResult> {
    if (!globalRouter) throw new Error('initRouter required before matchRoute')
    return globalRouter.match(pathname, options)
}

export function createRouter(
    config: RouterConfig,
    loader: ModuleLoader,
    availableModules: string[]
): HedhopRouter {
    return new HedhopRouter(config, loader, availableModules)
}
