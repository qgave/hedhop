import { RadixTree } from './match/radix'
import { isSafeRedirectTarget, normalizeTrailingSlash, stripBasePath, type TrailingSlashOption } from './path'
import { runMiddleware } from '../request/middleware/adapter'
import { isHttpError, HttpError } from '../shared/errors/http'
import { logServerError } from '../monitoring/server'
import {
    MAX_REWRITE_DEPTH,
    isValidStatus,
    logDebugError,
    readRouterSettings,
    sanitizeStatusText,
    shouldShowErrorDetails,
    type MatchOptions
} from './config'
import {
    buildFlatRoutes,
    type FlatRoute,
    type RouteHandlerData
} from './plan'
import {
    buildMethodNotAllowedResult,
    resolveApiDecision,
    runApiHandler
} from './api'
import {
    buildNotFoundResult,
    buildRouteErrorResult,
    preparePageConfig,
    renderRoutePage,
    type ModuleLoader
} from './render'
import type {
    PageModule,
    PageParams,
    RouteResult,
    RouterConfig,
    MiddlewareContext
} from '../types'

export class HedhopRouter {
    private tree = new RadixTree<RouteHandlerData>()
    private base: string
    private trailingSlash: TrailingSlashOption

    constructor(
        private config: RouterConfig,
        private loader: ModuleLoader,
        private availableModules: string[]
    ) {
        const settings = readRouterSettings(config)
        this.base = settings.base
        this.trailingSlash = settings.trailingSlash
        this.initialize()
    }

    getConfig(): RouterConfig {
        return this.config
    }

    async match(rawPathname: string, options: MatchOptions = {}): Promise<RouteResult> {
        return this.matchWithDepth(rawPathname, options, 0)
    }

    private async matchWithDepth(
        rawPathname: string,
        options: MatchOptions,
        rewriteDepth: number
    ): Promise<RouteResult> {
        const pathname = this.sanitize(rawPathname)
        const match = this.tree.lookup(pathname)

        if (match) return this.handleMatch(match, pathname, options, rewriteDepth)

        return this.notFound(options.url, options.request)
    }

    private showErrorDetails(): boolean {
        return shouldShowErrorDetails(this.config)
    }

    private debugError(message: string, error: unknown): void {
        logDebugError(this.config, message, error)
    }

    private initialize() {
        if (this.config.debug) {
            console.log('[Hedhop Router] Initializing routes...')
        }

        const flatRoutes = buildFlatRoutes(this.config, this.availableModules)

        for (const route of flatRoutes) {
            this.tree.insert(route.path, { route })
        }

        if (this.config.debug) {
            const stats = this.tree.getStats()
            console.log(`[Hedhop Router] Routes: ${stats.routeCount}, Nodes: ${stats.nodeCount}`)
        }
    }

    private sanitize(pathname: string): string {
        const stripped = stripBasePath(pathname || '/', this.base)
        const cleaned = stripped
            .replace(/\0/g, '')
            .replace(/\\/g, '')
            .replace(/\/+/g, '/')
            .replace(/\.\.+/g, '')
        const withLeading = cleaned.startsWith('/') ? cleaned : `/${cleaned}`
        return normalizeTrailingSlash(withLeading || '/', this.trailingSlash)
    }

    private async middlewareErrorResult(
        error: unknown,
        route: FlatRoute,
        params: PageParams,
        options: MatchOptions
    ): Promise<RouteResult> {
        if (!isHttpError(error)) return this.handleError(error, route, params, options)

        const status = isValidStatus(error.statusCode) ? error.statusCode : 500
        const statusText = sanitizeStatusText(error.statusText) || 'Internal Server Error'
        if (status >= 500 && options.request) {
            logServerError(error, options.request, { dev: this.showErrorDetails(), status })
        }
        const body = this.showErrorDetails() && error.message ? error.message : statusText
        return {
            component: null,
            config: {},
            params,
            status,
            response: new Response(body, {
                status,
                statusText,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }),
        }
    }

    private async runRouteMiddleware(
        route: FlatRoute,
        params: PageParams,
        pathname: string,
        options: MatchOptions,
        rewriteDepth: number
    ): Promise<RouteResult | null> {
        if (!route.middleware?.length) return null

        const ctx: MiddlewareContext = {
            pathname,
            params,
            url: options.url || pathname,
            request: options.request
        }

        try {
            const mwResult = await runMiddleware(route.middleware, ctx)
            if (mwResult.type === 'redirect') {
                if (!isSafeRedirectTarget(mwResult.path)) {
                    return this.handleError(
                        new HttpError('Invalid redirect target', 400, 'Bad Request'),
                        route,
                        params,
                        options
                    )
                }
                return {
                    component: null,
                    config: {},
                    params,
                    status: mwResult.status || 302,
                    redirect: {
                        path: mwResult.path,
                        status: mwResult.status || 302,
                        headers: mwResult.headers
                    }
                }
            }
            if (mwResult.type === 'rewrite') {
                if (rewriteDepth >= MAX_REWRITE_DEPTH) {
                    return {
                        component: null,
                        config: {},
                        params,
                        status: 508,
                        response: new Response('Loop Detected', { status: 508 }),
                    }
                }
                return this.matchWithDepth(mwResult.path, options, rewriteDepth + 1)
            }
            if (mwResult.type === 'error') {
                return {
                    component: null,
                    config: {},
                    params,
                    status: mwResult.status,
                    response: new Response(mwResult.body || 'Error', { status: mwResult.status }),
                }
            }
            return null
        } catch (error) {
            return this.middlewareErrorResult(error, route, params, options)
        }
    }

    private async handleMatch(
        match: { handler: RouteHandlerData; params: Record<string, string> },
        pathname: string,
        options: MatchOptions,
        rewriteDepth: number
    ): Promise<RouteResult> {
        const { route } = match.handler
        const params = match.params
        const middlewareResult = await this.runRouteMiddleware(route, params, pathname, options, rewriteDepth)
        if (middlewareResult) return middlewareResult

        let pageModule: PageModule & Record<string, unknown>
        try {
            if (!route.pagePath) throw new Error(`route ${route.path} missing pagePath`)
            pageModule = await this.loader(route.pagePath)
        } catch (error) {
            this.debugError('Failed to load page module', error)
            return this.handleError(error, route, params, options)
        }

        try {
            return await this.dispatchMatch(route, pageModule, params, pathname, options)
        } catch (error) {
            this.debugError('Route handling failed', error)
            return this.handleError(error, route, params, options)
        }
    }

    private async dispatchMatch(
        route: FlatRoute,
        pageModule: PageModule & Record<string, unknown>,
        params: PageParams,
        pathname: string,
        options: MatchOptions
    ): Promise<RouteResult> {
        const prepared = await preparePageConfig(pageModule, params, options.url, options.request)
        if (prepared.redirect) return prepared.redirect

        const method = (options.request?.method ?? options.method)?.toUpperCase()
        if (!options.skipApi && method) {
            const decision = resolveApiDecision(pageModule, method)
            if (decision.type === 'handler') {
                return runApiHandler(decision.handler, params, pathname, options, prepared.config, this.config)
            }
            if (decision.type === 'method-not-allowed') {
                if (
                    method === 'POST' &&
                    options.resolveProgressiveForm &&
                    options.request &&
                    typeof pageModule.default === 'function'
                ) {
                    const progressiveForm = await options.resolveProgressiveForm(options.request)
                    if (progressiveForm) {
                        return renderRoutePage(
                            this.loader,
                            this.config.fallback,
                            route,
                            pageModule,
                            prepared.config,
                            params
                        )
                    }
                }
                return buildMethodNotAllowedResult(params, pageModule)
            }
        }
        return renderRoutePage(this.loader, this.config.fallback, route, pageModule, prepared.config, params)
    }

    private async handleError(
        error: unknown,
        route: FlatRoute,
        params: PageParams = {},
        options: MatchOptions = {}
    ): Promise<RouteResult> {
        return buildRouteErrorResult(
            error,
            route,
            params,
            this.config,
            this.loader,
            options.url,
            options.request
        )
    }

    private async notFound(url?: string, request?: Request): Promise<RouteResult> {
        return buildNotFoundResult(this.config, this.loader, url, request)
    }
}

let globalRouter: HedhopRouter | null = null
let globalLoader: ModuleLoader | null = null

export const setModuleLoader = (loader: ModuleLoader): void => {
    globalLoader = loader
}

export const initRouter = (config: RouterConfig, availableModules: string[] = []): void => {
    if (!globalLoader) throw new Error('setModuleLoader required before initRouter')
    globalRouter = new HedhopRouter(config, globalLoader, availableModules)
}

export const getRouterConfig = (): RouterConfig | null => globalRouter?.getConfig() || null

export const matchRoute = async (
    pathname: string,
    options: MatchOptions = {}
): Promise<RouteResult> => {
    if (!globalRouter) throw new Error('initRouter required before matchRoute')
    return globalRouter.match(pathname, options)
}

export const createRouter = (
    config: RouterConfig,
    loader: ModuleLoader,
    availableModules: string[]
): HedhopRouter => new HedhopRouter(config, loader, availableModules)
