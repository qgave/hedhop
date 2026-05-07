import { isHttpError } from '../shared/errors/http'
import { logServerError } from '../monitoring/server'
import type {
    APIHandler,
    PageConfig,
    PageParams,
    PageModule,
    RouteResult,
    RouterConfig
} from '../types'
import {
    isValidStatus,
    logDebugError,
    sanitizeStatusText,
    shouldShowErrorDetails,
    type MatchOptions
} from './config'

type ApiDecision =
    | { type: 'page' }
    | { type: 'handler'; handler: APIHandler }
    | { type: 'method-not-allowed' }

export const resolveApiDecision = (mod: PageModule & Record<string, unknown>, method: string): ApiDecision => {
    const handler = mod[method === 'HEAD' ? 'GET' : method]
    const hasDefault = typeof mod.default === 'function'

    if ((method === 'GET' || method === 'HEAD') && hasDefault) return { type: 'page' }
    if (typeof handler === 'function') return { type: 'handler', handler: handler as APIHandler }
    return { type: 'method-not-allowed' }
}

const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const

const isMethodAllowed = (mod: Record<string, unknown>, method: string): boolean => {
    if (method === 'GET' || method === 'HEAD') {
        return typeof mod.default === 'function' ||
            typeof mod[method === 'HEAD' ? 'GET' : method] === 'function'
    }
    return typeof mod[method] === 'function'
}

const allowHeader = (mod: Record<string, unknown>): string =>
    HTTP_METHODS.filter((method) => isMethodAllowed(mod, method)).join(', ')

export const buildMethodNotAllowedResult = (
    params: PageParams,
    mod: Record<string, unknown>
): RouteResult => {
    const allow = allowHeader(mod)
    return {
        component: null,
        config: { meta: { title: '405 - Method Not Allowed' } },
        params,
        status: 405,
        headers: { Allow: allow },
        response: new Response('Method Not Allowed', { status: 405, headers: { Allow: allow } }),
    }
}

const createApiErrorResult = (
    params: PageParams,
    error: unknown,
    routerConfig: RouterConfig
): RouteResult => {
    const httpError = isHttpError(error) ? error : null
    const status = httpError && isValidStatus(httpError.statusCode) ? httpError.statusCode : 500
    const statusText = sanitizeStatusText(
        httpError ? httpError.statusText : 'Internal Server Error'
    ) || 'Internal Server Error'
    const showDetails = shouldShowErrorDetails(routerConfig)
    const body = httpError
        ? (showDetails && httpError.message ? httpError.message : statusText)
        : (routerConfig.debug && error instanceof Error && error.message
            ? error.message
            : 'Internal Server Error')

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

export const runApiHandler = async (
    handler: APIHandler,
    params: PageParams,
    pathname: string,
    options: MatchOptions,
    pageConfig: PageConfig,
    routerConfig: RouterConfig
): Promise<RouteResult> => {
    try {
        const url = new URL(options.url || pathname, 'http://localhost')
        const request = options.request ?? new Request(url, {
            method: options.method?.toUpperCase() || 'GET',
        })
        const response = await handler({
            request,
            params,
            url,
        })
        return {
            component: null,
            config: pageConfig,
            params,
            status: response.status,
            headers: response.headers,
            response,
        }
    } catch (error) {
        logDebugError(routerConfig, 'API handler failed', error)
        const result = createApiErrorResult(params, error, routerConfig)
        if (options.request && (result.status ?? 500) >= 500) {
            logServerError(error, options.request, {
                dev: shouldShowErrorDetails(routerConfig),
                status: result.status ?? 500,
            })
        }
        return result
    }
}
