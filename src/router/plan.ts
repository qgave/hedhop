import type { ReactElement, ReactNode } from 'react'
import type { Middleware, Route, RouterConfig } from '../types'

export interface FlatRoute {
    path: string
    layoutPaths: string[]
    pagePath?: string
    errorElement?: ReactElement
    suspenseFallback?: ReactNode
    suspense?: boolean
    middleware?: Middleware[]
}

export interface RouteHandlerData {
    route: FlatRoute
}

interface FlattenContext {
    parentLayoutPaths: string[]
    basePath: string
    inheritedErrorElement?: ReactElement
    inheritedFallback?: ReactNode
    inheritedMiddleware?: Middleware[]
    inheritedSuspense?: boolean
}

interface PlannedRouteItem {
    currentPath: string
    childContext: FlattenContext
    route?: FlatRoute
}

const resolveRoutePath = (basePath: string, itemPath?: string): string => {
    if (!itemPath) return basePath
    const cleanPath = itemPath.startsWith('/') ? itemPath : `/${itemPath}`
    if (basePath === '/') return cleanPath
    return basePath + cleanPath
}

const planRouteItem = (item: Route, context: FlattenContext): PlannedRouteItem => {
    const parentLayoutPaths = [...context.parentLayoutPaths]
    if (item.layout) parentLayoutPaths.push(item.layout)

    const errorElement = item.error || context.inheritedErrorElement
    const suspense = item.suspense ?? context.inheritedSuspense
    const middleware = [...(context.inheritedMiddleware ?? []), ...(item.middleware || [])]
    const currentPath = resolveRoutePath(context.basePath, item.path)
    const childContext: FlattenContext = {
        ...context,
        parentLayoutPaths,
        inheritedErrorElement: errorElement,
        inheritedFallback: context.inheritedFallback,
        inheritedMiddleware: middleware,
        inheritedSuspense: suspense,
    }

    const route = item.page
        ? {
            path: currentPath || '/',
            layoutPaths: parentLayoutPaths,
            pagePath: item.page,
            errorElement,
            suspenseFallback: context.inheritedFallback,
            suspense,
            middleware: middleware.length > 0 ? middleware : undefined
        }
        : undefined

    return { currentPath, childContext, route }
}

const MODULE_EXTENSION = /\.(?:tsx|ts|jsx|js)$/

const expandMountedRoutes = (basePath: string, mountDir: string, availableModules: string[]): Route[] => {
    const routes: Route[] = []
    // mountDir is relative to the project src/ dir, e.g. 'pages/demo'
    const normalizedMountDir = mountDir
        .replace(/^@\//, '')
        .replace(/^\/+/, '')
        .replace(/^src\//, '')
        .replace(/\/+$/, '')
    const prefix = `/src/${normalizedMountDir}`

    for (const modulePath of availableModules) {
        if (!modulePath.startsWith(prefix + '/')) continue

        let relativePath = modulePath
            .slice(prefix.length)
            .replace(MODULE_EXTENSION, '')
            .replace(/\/index$/, '')

        relativePath = relativePath.replace(/\[([^\]]+)\]/g, ':$1')

        let fullPath = basePath
        if (basePath === '/') {
            if (relativePath) fullPath = relativePath
        } else if (relativePath) {
            fullPath = basePath + relativePath
        }

        const pageRef = normalizedMountDir +
            modulePath.slice(prefix.length).replace(MODULE_EXTENSION, '')

        routes.push({ path: fullPath, page: pageRef })
    }
    return routes
}

const flattenRoutes = (items: Route[], availableModules: string[], context: FlattenContext): FlatRoute[] => {
    const routes: FlatRoute[] = []

    for (const item of items) {
        const { currentPath, childContext, route } = planRouteItem(item, context)
        if (route) routes.push(route)

        if (item.mount) {
            const mounted = expandMountedRoutes(currentPath || '/', item.mount, availableModules)
            routes.push(...flattenRoutes(mounted, availableModules, { ...childContext, basePath: '' }))
        }

        if (item.children) {
            routes.push(...flattenRoutes(item.children, availableModules, { ...childContext, basePath: currentPath }))
        }
    }
    return routes
}

export const buildFlatRoutes = (config: RouterConfig, availableModules: string[]): FlatRoute[] =>
    flattenRoutes(config.routes, availableModules, {
        parentLayoutPaths: [],
        basePath: '',
        inheritedErrorElement: config.errorElement,
        inheritedFallback: config.fallback,
    })
