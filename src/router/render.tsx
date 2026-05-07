import { cloneElement, Suspense } from 'react'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import { resolveConfig } from './page-config'
import { isSafeRedirectTarget } from './path'
import { isValidStatus, sanitizeStatusText, shouldShowErrorDetails } from './config'
import type { FlatRoute } from './plan'
import { isHttpError, HttpError } from '../shared/errors/http'
import { logServerError } from '../monitoring/server'
import type {
    PageConfig,
    PageModule,
    PageParams,
    RouteResult,
    RouterConfig
} from '../types'

export type ModuleLoader = (path: string) => Promise<PageModule>

const resolvePageConfig = async (
    pageModule: PageModule,
    params: PageParams,
    url?: string,
    request?: Request
): Promise<PageConfig> => {
    if (!pageModule.config) return {}
    return resolveConfig(pageModule.config, params, url, request)
}

export const preparePageConfig = async (
    pageModule: PageModule,
    params: PageParams,
    url?: string,
    request?: Request
): Promise<{ config: PageConfig; redirect?: RouteResult }> => {
    const config = await resolvePageConfig(pageModule, params, url, request)
    if (!config.redirect) return { config }
    if (!isSafeRedirectTarget(config.redirect)) {
        throw new HttpError('Invalid redirect target', 400, 'Bad Request')
    }
    return {
        config,
        redirect: {
            component: null,
            config,
            params,
            redirect: {
                path: config.redirect,
                status: config.redirectStatus || 302
            }
        }
    }
}

const renderPageContent = (
    Component: ComponentType<{ params: PageParams }>,
    params: PageParams,
    config: PageConfig,
    route: FlatRoute,
    fallback: ReactNode | undefined
): ReactNode => {
    const shouldSuspend = config.suspense ?? route.suspense ?? false
    const page = <Component params={params} />
    if (!shouldSuspend) return page
    return (
        <Suspense fallback={route.suspenseFallback ?? fallback ?? <div>Loading...</div>}>
            {page}
        </Suspense>
    )
}

const wrapWithLayouts = async (
    loader: ModuleLoader,
    content: ReactNode,
    layoutPaths: string[]
): Promise<ReactNode> => {
    let wrapped = content
    for (let i = layoutPaths.length - 1; i >= 0; i--) {
        const mod = await loader(layoutPaths[i])
        const Layout = mod.default as unknown as ComponentType<{ children: ReactNode }>
        if (!Layout) throw new Error(`Failed to load layout ${layoutPaths[i]}`)
        wrapped = <Layout>{wrapped}</Layout>
    }
    return wrapped
}

export const renderRoutePage = async (
    loader: ModuleLoader,
    fallback: ReactNode | undefined,
    route: FlatRoute,
    pageModule: PageModule,
    config: PageConfig,
    params: PageParams
): Promise<RouteResult> => {
    if (typeof pageModule.default !== 'function') {
        throw new Error(`route ${route.path} has no default component`)
    }
    const content = renderPageContent(
        pageModule.default,
        params,
        config,
        route,
        fallback
    )
    const wrapped = await wrapWithLayouts(loader, content, route.layoutPaths)
    return {
        component: wrapped,
        config,
        params,
        pagePath: route.pagePath,
        layoutPaths: route.layoutPaths,
    }
}

const loadSpecialPage = async (
    loader: ModuleLoader,
    pagePath: string | undefined,
    url?: string,
    request?: Request
): Promise<{ component: ReactNode; config: PageConfig; pagePath: string } | null> => {
    if (!pagePath) return null

    try {
        const pageModule = await loader(pagePath)
        const Page = pageModule.default
        if (typeof Page !== 'function') return null
        const config = pageModule.config
            ? await resolveConfig(pageModule.config, {}, url, request)
            : {}
        return { component: <Page params={{}} />, config, pagePath }
    } catch (error) {
        console.error(`[Hedhop Router] Failed to load custom page "${pagePath}":`, error)
        return null
    }
}

const ErrorBoundaryFallback = ({
    error,
    errorElement,
    status,
    statusText,
    showDetails,
}: {
    error: Error
    errorElement?: ReactElement
    status?: number
    statusText?: string
    showDetails?: boolean
}) => {
    if (errorElement) {
        return cloneElement(errorElement as ReactElement<{ error?: Error }>, { error })
    }
    const heading = status && status !== 500 ? `${status} ${statusText || 'Error'}` : 'Error'
    const detail = showDetails
        ? (error.message || statusText || 'Internal Server Error')
        : (statusText || 'Internal Server Error')
    return (
        <div style={{ padding: '2rem', textAlign: 'center', color: '#dc2626' }}>
            <h1>{heading}</h1>
            <p>{detail}</p>
        </div>
    )
}

export const buildRouteErrorResult = async (
    error: unknown,
    route: FlatRoute,
    params: PageParams,
    routerConfig: RouterConfig,
    loader: ModuleLoader,
    url?: string,
    request?: Request
): Promise<RouteResult> => {
    const httpError = isHttpError(error) ? error : null
    const status = httpError && isValidStatus(httpError.statusCode) ? httpError.statusCode : 500
    const statusText = sanitizeStatusText(
        httpError ? httpError.statusText : 'Internal Server Error'
    ) || 'Internal Server Error'

    if (status >= 500 && request) {
        logServerError(error, request, { dev: shouldShowErrorDetails(routerConfig), status })
    }

    if (status === 500) {
        const page = await loadSpecialPage(loader, routerConfig.error, url, request)
        if (page) return {
            ...page,
            layoutPaths: [],
            params: {},
            status: 500,
        }
    }

    const errorElement = route.errorElement || routerConfig.errorElement
    const err = error instanceof Error ? error : new Error(String(error))

    return {
        component: (
            <ErrorBoundaryFallback
                error={err}
                errorElement={errorElement}
                status={status}
                statusText={statusText}
                showDetails={shouldShowErrorDetails(routerConfig)}
            />
        ),
        config: {},
        params,
        status
    }
}

export const buildNotFoundResult = async (
    routerConfig: RouterConfig,
    loader: ModuleLoader,
    url?: string,
    request?: Request
): Promise<RouteResult> => {
    const page = await loadSpecialPage(loader, routerConfig.notFound, url, request)
    if (page) {
        return {
            ...page,
            config: {
                ...page.config,
                meta: { ...page.config.meta, title: page.config.meta?.title || page.config.metadata?.title || '404 - Not Found' },
                metadata: { ...page.config.metadata, title: page.config.metadata?.title || page.config.meta?.title || '404 - Not Found' }
            },
            layoutPaths: [],
            params: {},
            status: 404
        }
    }

    return {
        component: (
            <div style={{ padding: '2rem', textAlign: 'center' }}>
                <h1>404 - Not Found</h1>
            </div>
        ),
        config: { meta: { title: '404 - Not Found' } },
        params: {},
        status: 404
    }
}
