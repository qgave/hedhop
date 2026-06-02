import { applyServerTiming, type ServerTimingMetric } from '../../monitoring/server'
import { requestContext } from '../../request/context'
import { validateRequestOrigin } from '../../security/csrf'
import { generateNonce } from '../../security/nonce'
import type { Router } from '../../router/define'
import type { TrailingSlashOption } from '../../router/path'
import { canonicalizeTrailingSlash } from '../../shared/utils/trailing-slash'
import { getAllowedActions, handleServerActions } from './actions'
import { createErrorResponse } from './errors'
import { createSecureResponse, forbiddenResponse } from './http'
import { renderMatchedResult } from './render'
import { createPageModuleLoader, detectProgressiveForm, parseRequest } from './request'
import { timingNow } from './timing'
import type {
    ActionManifest,
    ModuleLoaderMap,
    RenderToReadableStream,
    SecureResponse,
    SecurityRuntimeOptions,
    ServerActionRuntime,
    SSREntry,
    UserAppModule,
} from './types'

type ParsedRequestInfo = Awaited<ReturnType<typeof parseRequest>>

export type RscHandlerOptions = {
    loadUserApp: () => Promise<UserAppModule>
    pageModules: ModuleLoaderMap
    layoutModules: ModuleLoaderMap
    componentModules: ModuleLoaderMap
    actionManifest: ActionManifest
    loadSsrModule: () => Promise<SSREntry>
    renderToReadableStream: RenderToReadableStream
    actionRuntime: ServerActionRuntime
    security: SecurityRuntimeOptions
    dev: boolean
    prod: boolean
    base: string
    trailingSlash: TrailingSlashOption
    streaming: boolean
    ssrTimeout: number
    allowedOrigins?: string[]
    trustSameSite?: boolean
    exemptPaths?: string[]
}

export type RscHandler = {
    handle: (request: Request) => Promise<Response>
    reset: () => void
}

export const createRscHandler = (options: RscHandlerOptions): RscHandler => {
    const secure = createSecureResponse(options.security)
    const cspMode = options.security.cspMode ?? 'report-only'
    let userApp: UserAppModule | null = null
    let router: Router | null = null
    let initPromise: Promise<void> | null = null
    let initGeneration = 0

    const getUserApp = async (): Promise<UserAppModule> => {
        if (!userApp) userApp = await options.loadUserApp()
        return userApp
    }

    const loadPageModule = createPageModuleLoader({
        pages: options.pageModules,
        layouts: options.layoutModules,
        components: options.componentModules,
    })

    const initialize = async (generation: number): Promise<void> => {
        if (options.dev) {
            console.log('[Hedhop RSC] Starting initialization...')
            console.log('[Hedhop RSC] pageModules:', Object.keys(options.pageModules).length)
            console.log('[Hedhop RSC] layoutModules:', Object.keys(options.layoutModules).length)
        }

        const app = await options.loadUserApp()
        if (generation !== initGeneration) return
        if (options.dev) console.log('[Hedhop RSC] router:', app.router ? 'loaded' : 'undefined')

        app.router.init(
            loadPageModule,
            Object.keys(options.pageModules)
        )

        if (generation !== initGeneration) return
        userApp = app
        router = app.router

        if (options.dev) console.log('[Hedhop RSC] Initialization complete')
    }

    const ensureInitialized = async (): Promise<void> => {
        while (!router) {
            if (!initPromise) {
                const generation = initGeneration
                const pending = initialize(generation)
                    .catch((error) => {
                        if (generation !== initGeneration) return
                        router = null
                        userApp = null
                        throw error
                    })
                    .finally(() => {
                        if (initPromise === pending) initPromise = null
                    })
                initPromise = pending
            }
            await initPromise
        }
    }

    const prepareRequest = async (
        request: Request,
        secureWithNonce: (response: Response) => Response
    ): Promise<{ response?: Response; routeInfo?: ParsedRequestInfo }> => {
        if (!validateRequestOrigin(request, {
            requireOrigin: options.prod,
            allowedOrigins: options.allowedOrigins,
            trustSameSite: options.trustSameSite,
            exemptPaths: options.exemptPaths,
        })) {
            return { response: forbiddenResponse(secureWithNonce) }
        }

        const routeInfo = await parseRequest(request, {
            base: options.base,
            trailingSlash: options.trailingSlash,
        })
        if (!routeInfo.isRscRequest && (request.method === 'GET' || request.method === 'HEAD')) {
            const canonical = canonicalizeTrailingSlash(routeInfo.url.pathname, options.trailingSlash)
            if (canonical && canonical !== routeInfo.url.pathname) {
                return {
                    response: secureWithNonce(new Response(null, {
                        status: 308,
                        headers: { Location: `${canonical}${routeInfo.url.search}`, 'Cache-Control': 'no-store' },
                    })),
                }
            }
        }
        return { routeInfo }
    }

    const handle = async (request: Request): Promise<Response> => {
        const startedAt = timingNow()
        const nonce = cspMode === 'off' ? undefined : generateNonce()
        const secureWithNonce: SecureResponse = (response, responseNonce = nonce) =>
            secure(response, responseNonce ?? nonce)
        const timings: ServerTimingMetric[] = []

        try {
            await ensureInitialized()

            if (!router) throw new Error('[Hedhop] Router failed to initialize')
            const activeRouter = router

            const prepared = await prepareRequest(request, secureWithNonce)
            if (prepared.response) return prepared.response
            const { url, pathname, isRscRequest, actionId } = prepared.routeInfo!
            const routeStartedAt = timingNow()
            let progressiveForm: FormData | undefined
            let progressiveError: unknown
            const canResolveProgressiveForm = !isRscRequest && request.method === 'POST' && !actionId
            const result = await requestContext.run({ request, config: {} }, () =>
                activeRouter.match(pathname, {
                    url: url.href,
                    request,
                    skipApi: Boolean(actionId),
                    ...(canResolveProgressiveForm
                        ? {
                            resolveProgressiveForm: async (candidate: Request) => {
                                try {
                                    progressiveForm = await detectProgressiveForm(candidate, false)
                                    return progressiveForm
                                } catch (error) {
                                    progressiveError = error
                                    return undefined
                                }
                            },
                        }
                        : {}),
                })
            )
            timings.push({ name: 'route', description: 'Route match', duration: timingNow() - routeStartedAt })
            if (progressiveError) throw progressiveError

            // API routes (e.g. POST handlers) return their Response directly
            if (result.response) return applyServerTiming(secureWithNonce(result.response), timings)

            const response = await requestContext.run(
                { request, config: result.config, component: result.component, params: result.params, nonce },
                async () => {
                    const action = await handleServerActions({
                        request,
                        isRscRequest,
                        actionId,
                        progressiveForm,
                        allowedActions: getAllowedActions(options.actionManifest, result),
                        manifest: options.actionManifest,
                        prod: options.prod,
                        runtime: options.actionRuntime,
                        secure: secureWithNonce,
                    })
                    if (action.response) return action.response
                    return renderMatchedResult({
                        request,
                        result,
                        isRscRequest,
                        nonce,
                        action,
                        timings,
                        secure: secureWithNonce,
                        renderToReadableStream: options.renderToReadableStream,
                        loadSsrModule: options.loadSsrModule,
                        getUserApp,
                        streaming: options.streaming,
                        ssrTimeout: options.ssrTimeout,
                    })
                }
            )
            return applyServerTiming(response, timings)
        } catch (error) {
            if (timings.length === 0) {
                timings.push({ name: 'error', description: 'Error handling', duration: timingNow() - startedAt })
            }
            return applyServerTiming(
                createErrorResponse(error, request, timingNow() - startedAt, {
                    secure: secureWithNonce,
                    dev: options.dev,
                }),
                timings
            )
        }
    }

    const reset = (): void => {
        initGeneration++
        initPromise = null
        router = null
        userApp = null
    }

    return { handle, reset }
}
