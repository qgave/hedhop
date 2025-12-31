

export { registerHydrationStrategy } from '../runtime/hydration/strategy-registry'
export { navigate, prefetch, onNavigate, isReady, getNavigationState, onNavigationStateChange } from '../engine/router'

export { useNavigationState, useParams, usePathname, usePendingNavigation, usePageView, useNavigationTiming, usePreloadLinks } from './hooks'

export { defineConfig, defaults } from './types/config'

export { z } from 'zod'

export { brand, unbrand, routeParam, validateUUID, validateEmail, validateSlug, createTypeGuard } from './types/branded'
export type { Brand, Unbrand, BrandOf, RouteParam, UUID, Email, Slug } from './types/branded'

export { VERSION } from '../shared/constants'



export type { PageConfig, PageProps, PageParams, PageMetadata, LayoutProps, ConfigContext, ConfigExport, SSRStrategy } from './types/page'
export type { Route, RouterConfig, RouteResult, NavigationState } from './types/router'
export type { Middleware, MiddlewareContext, MiddlewareResult } from './types/middleware'
export type { APIContext, APIHandler, APIRoute } from './types/api'

export type { Config as HedhopConfig } from './types/config'

export type { HydrationStrategy } from '../runtime/hydration/micro'
export type { DetectedIsland, DetectionOptions } from '../runtime/hydration/islands'

