import {
    Router,
    route,
    Head,
    Body,
    StreamBoundary,
    HedhopConfigError,
    brand,
    unbrand,
    routeParam,
    validateEmail,
    validateSlug,
    validateUUID,
    createTypeGuard,
    type HedhopConfig,
    type HeadProps,
    type BodyProps,
    type StreamBoundaryProps,
    type LinkProps as RootLinkProps,
    type ImageProps as RootImageProps,
    type IslandProps as RootIslandProps,
    type ErrorBoundaryProps as RootErrorBoundaryProps,
    type AsyncErrorBoundaryProps as RootAsyncErrorBoundaryProps,
    type RouteErrorBoundaryProps as RootRouteErrorBoundaryProps,
    type Brand as RootBrand,
    type Unbrand as RootUnbrand,
    type UUID as RootUUID,
    type PageConfig as RootPageConfig,
} from 'hedhop'
import {
    moduleRef,
    HedhopConfigError as ApiHedhopConfigError,
    type Brand,
    type Unbrand,
    type BrandOf,
    type RouteParam,
    type ModuleRef,
    type UUID,
    type Email,
    type Slug,
    type PageConfig,
    type PageProps,
    type PageParams,
    type PageMetadata,
    type LayoutProps,
    type ConfigContext,
    type ConfigExport,
    type Route,
    type RouterConfig,
    type RouteResult,
    type NavigationState,
    type Middleware,
    type MiddlewareContext,
    type MiddlewareResult,
    type APIContext,
    type APIHandler,
    type APIRoute,
    type HedhopConfig as ApiHedhopConfig,
    type HydrationStrategy as ApiHydrationStrategy,
    type DetectedIsland,
    type DetectionOptions,
} from 'hedhop/api'
import {
    layout,
    RouteBuilder,
    LayoutBuilder,
    registerHydrationStrategy,
    onNavigate,
    isReady,
    getNavigationState,
    onNavigationStateChange,
    useNavigationState,
    usePendingNavigation,
    usePageView,
    useNavigationTiming,
    usePreloadLinks,
    VERSION,
    z,
} from 'hedhop/api'
import {
    navigate,
    prefetch,
    useParams,
    usePathname,
    useLocation,
    useSearchParams,
    useHash,
    trackVitals,
    type HydrationStrategy,
    type Location,
    type NavigationState as ClientNavigationState,
    type PageParams as ClientPageParams,
} from 'hedhop/client'
import {
    getRequest,
    matchRoute,
    applySecurityHeaders,
    getSecurityHeaders,
    hstsForEnv,
    csrfProtection,
    validateRequestOrigin,
    validateCsrfToken,
    verifyCsrfToken,
    generateCsrfToken,
    generateSignedCsrfToken,
    setCsrfCookie,
    escapeHtml,
    sanitizeUrl,
    sanitizeFilename,
    createSessionCookie,
    expireSessionCookie,
    readSessionToken,
    generateSessionToken,
    hashSessionToken,
    sessionCookieName,
    SESSION_COOKIE_BASE,
    SESSION_MAX_AGE,
    parseCookies,
    serializeCookie,
    redirect,
    json,
    parseFormData,
    validationError,
    HttpError,
    isHttpError,
    unstable_cache,
    createRouter,
    HedhopRouter,
    requestContext,
    setContextStorage,
    type PageProps as ServerPageProps,
    type MiddlewareContext as ServerMiddlewareContext,
    type SecurityHeadersOptions,
    type OriginValidationOptions,
    type SessionCookieOptions,
    type CacheOptions as ServerCacheOptions,
    type CookieOptions,
    type ActionArgs,
    type ActionResult,
    type RouteDefinition,
    type PageModule,
    type RouteResult as ServerRouteResult,
    type RouterConfig as ServerRouterConfig,
    type LayoutProps as ServerLayoutProps,
    type PageMetadata as ServerPageMetadata,
    type PageConfig as ServerPageConfig,
    type ConfigContext as ServerConfigContext,
    type ConfigExport as ServerConfigExport,
    type PageParams as ServerPageParams,
    type Middleware as ServerMiddleware,
    type MiddlewareResult as ServerMiddlewareResult,
} from 'hedhop/server'
import {
    cachedFetch,
    cachedOperation,
    stableStringify,
    cache,
    MemoryCache,
    defineCache,
    createTypedCache,
    query,
    optimistic,
    invalidate,
    clearQueries,
    subscribeQuery,
    type CacheOptions,
    type QueryOptions,
} from 'hedhop/data'
import {
    defineConfig,
    defaults,
    HedhopConfigError as ConfigHedhopConfigError,
    loadHedhopConfig,
    type Config,
    type ResolvedConfig,
    type HedhopConfig as ConfigHedhopConfig,
    type Routing,
    type ServerConfig,
    type SecurityConfig,
    type Hedhop,
} from 'hedhop/config'
import {
    Link,
    Image,
    Island,
    ErrorBoundary,
    AsyncErrorBoundary,
    RouteErrorBoundary,
    type LinkProps,
    type ImageProps,
    type IslandProps,
    type ErrorBoundaryProps,
    type ErrProps,
    type ErrFallback,
    type AsyncErrorBoundaryProps,
    type RouteErrorBoundaryProps,
} from 'hedhop/components'
import {
    hedhop,
    boundaryValidator,
    loadHedhopConfigWithMeta,
    type HedhopPluginOptions,
    type BoundaryValidatorOptions,
    type Hedhop as ViteHedhop,
} from 'hedhop/vite'
import { createNodeServer, type NodeAdapterOptions } from 'hedhop/adapters/node'
import vercel, { type VercelAdapterOptions } from 'hedhop/adapters/vercel'
import cloudflare, { type CloudflareAdapterOptions } from 'hedhop/adapters/cloudflare'
import pkg from 'hedhop/package.json'

const router: Router = new Router()
router.map(route('/').page('pages/home'))
const layoutBuilder: LayoutBuilder = layout('layouts/root')
const routeBuilder: RouteBuilder = route('/about')
const layoutRoute: Route = layoutBuilder.children([routeBuilder.page('pages/about')])

const config: HedhopConfig = { debug: false, routing: { trailingSlash: false } }
const apiConfig: ApiHedhopConfig = config
const configType: ConfigHedhopConfig = config
const resolved: ResolvedConfig = defaults({ mode: 'development', command: 'serve' })
const loadedConfig: Hedhop = resolved
const configAlias: Config = defineConfig(config)
const ref: ModuleRef = moduleRef('pages/home')
const brandedConfig: Brand<string, 'demo'> = brand<Brand<string, 'demo'>>('value')
const unbrandedConfig: Unbrand<typeof brandedConfig> = unbrand(brandedConfig)
const brandOfConfig: BrandOf<typeof brandedConfig> = 'demo'
const rootBranded: RootBrand<string, 'demo'> = brandedConfig
const rootUnbranded: RootUnbrand<RootBrand<string, 'demo'>> = unbrandedConfig
const routeParamValue: RouteParam<'id'> = routeParam<'id'>('42')
const uuidResult = validateUUID('550e8400-e29b-41d4-a716-446655440000')
const emailResult = validateEmail('dev@hedhop.test')
const slugResult = validateSlug('hello-world')
const uuidValue: UUID = uuidResult.success ? uuidResult.value : (() => { throw new Error('bad uuid') })()
const rootUuidValue: RootUUID = uuidValue
const emailValue: Email = emailResult.success ? emailResult.value : (() => { throw new Error('bad email') })()
const slugValue: Slug = slugResult.success ? slugResult.value : (() => { throw new Error('bad slug') })()
const validators = [validateUUID, validateEmail, validateSlug, createTypeGuard]
const pageConfig: PageConfig = { meta: { title: 'Home' } }
const rootPageConfig: RootPageConfig = pageConfig
const pageParams: PageParams = { id: '1' }
const pageMetadata: PageMetadata = { title: 'Home' }
const pageProps: PageProps = { params: pageParams }
const layoutProps: LayoutProps = { children: null }
const configContext: ConfigContext = { params: pageParams, url: '/' }
const configExport: ConfigExport = { meta: pageMetadata }
const routeValue: Route = { path: '/', page: 'pages/home' }
const routerConfig: RouterConfig = { routes: [routeValue] }
const routeResult: RouteResult = { component: null, config: pageConfig, params: pageParams }
const navigationState: NavigationState = { isPending: false, currentPath: '/' }
const middleware: Middleware = (ctx) => ({ type: 'next', ...(ctx.pathname ? {} : {}) })
const middlewareContext: MiddlewareContext = {
    pathname: '/',
    params: pageParams,
    url: 'https://app.test/',
}
const middlewareResult: MiddlewareResult = { type: 'next' }
const apiContext: APIContext = {
    request: new Request('https://app.test/api'),
    params: pageParams,
    url: new URL('https://app.test/api'),
}
const apiHandler: APIHandler = (ctx) => new Response(ctx.request.method)
const apiRoute: APIRoute = { GET: apiHandler }
const apiHydrationStrategy: ApiHydrationStrategy = 'visible'
const detectedIsland: DetectedIsland = {
    id: 'island-1',
    path: 'islands/counter',
    props: { initial: 0 },
    strategy: 'idle',
}
const detectionOptions: DetectionOptions = { selector: '#root' }
const hydrationStrategy: HydrationStrategy = 'eager'
const locationValue: Location = { pathname: '/', search: '', hash: '' }
const clientNavigationState: ClientNavigationState = { isPending: false, currentPath: '/' }
const clientPageParams: ClientPageParams = { id: '1' }
const serverPageProps: ServerPageProps = { params: pageParams }
const serverMiddlewareContext: ServerMiddlewareContext = {
    pathname: '/',
    params: pageParams,
    url: 'https://app.test/',
}
const serverPageParams: ServerPageParams = { id: '1' }
const serverPageMetadata: ServerPageMetadata = { title: 'Home' }
const serverPageConfig: ServerPageConfig = { meta: serverPageMetadata }
const serverLayoutProps: ServerLayoutProps = { children: null }
const serverConfigContext: ServerConfigContext = { params: serverPageParams }
const serverConfigExport: ServerConfigExport = serverPageConfig
const serverMiddleware: ServerMiddleware = (_ctx) => ({ type: 'next' })
const serverMiddlewareResult: ServerMiddlewareResult = { type: 'next' }
const serverRouteResult: ServerRouteResult = {
    component: null,
    config: serverPageConfig,
    params: serverPageParams,
}
const serverRouterConfig: ServerRouterConfig = { routes: [routeValue] }
const securityHeadersOptions: SecurityHeadersOptions = { cspMode: 'enforce' }
const originValidationOptions: OriginValidationOptions = { trustSameSite: true }
const sessionCookieOptions: SessionCookieOptions = { sameSite: 'Strict' }
const serverCacheOptions: ServerCacheOptions = { scope: 'global' }
const cookieOptions: CookieOptions = { httpOnly: true }
const actionArgs: ActionArgs = {
    request: new Request('https://app.test/action', { method: 'POST' }),
    formData: new FormData(),
    params: { id: '1' },
}
const actionResult: ActionResult = { success: true }
const routeDefinition: RouteDefinition = { path: '/about', page: 'pages/about' }
const pageModule: PageModule = { default: (_props: PageProps) => null, config: pageConfig }
const routingConfig: Routing = { trailingSlash: false }
const serverConfig: ServerConfig = { port: 7105 }
const securityConfig: SecurityConfig = { csp: 'report-only' }
const headProps: HeadProps = { children: null }
const bodyProps: BodyProps = { children: null }
const streamBoundaryProps: StreamBoundaryProps = { children: null, fallback: null }
const linkProps: LinkProps = { href: '/', children: 'Home' }
const rootLinkProps: RootLinkProps = linkProps
const imageProps: ImageProps = { src: '/hero.png', alt: 'Hero' }
const rootImageProps: RootImageProps = imageProps
const islandProps: IslandProps = { children: null, strategy: 'visible' }
const rootIslandProps: RootIslandProps = islandProps
const errProps: ErrProps = { error: new Error('boom'), reset: () => {} }
const errFallback: ErrFallback = ({ error }) => error.message
const errorBoundaryProps: ErrorBoundaryProps = { children: null, fallback: errFallback }
const rootErrorBoundaryProps: RootErrorBoundaryProps = errorBoundaryProps
const asyncErrorBoundaryProps: AsyncErrorBoundaryProps = { children: null }
const rootAsyncErrorBoundaryProps: RootAsyncErrorBoundaryProps = asyncErrorBoundaryProps
const routeErrorBoundaryProps: RouteErrorBoundaryProps = { children: null }
const rootRouteErrorBoundaryProps: RootRouteErrorBoundaryProps = routeErrorBoundaryProps
const pluginOptions: HedhopPluginOptions = {}
const boundaryValidatorOptions: BoundaryValidatorOptions = { enabled: true }
const viteLoaded: ViteHedhop = resolved
const nodeOptions: NodeAdapterOptions = { port: 0 }
const vercelOptions: VercelAdapterOptions = { runtime: 'nodejs24.x' }
const cloudflareOptions: CloudflareAdapterOptions = { name: 'app' }
const cacheOptions: CacheOptions = { scope: 'global' }
const queryOptions: QueryOptions = { cacheKey: 'home' }
const configErrors = [HedhopConfigError, ApiHedhopConfigError, ConfigHedhopConfigError]
const version: string = VERSION

// Invalid assignment checks.
// @ts-expect-error UUID cannot be assigned to Email
const badEmailFromUuid: Email = uuidValue
// @ts-expect-error plain string cannot be assigned to branded UUID
const badUuidFromString: UUID = '550e8400-e29b-41d4-a716-446655440000'
// @ts-expect-error wrong brand tag cannot be assigned
const badBrandTag: Brand<string, 'other'> = brandedConfig
// @ts-expect-error PageConfig.ssr was removed
const badPageConfig: PageConfig = { ssr: 'full' }
// @ts-expect-error StreamBoundary stream prop was removed
const badStreamBoundaryStream: StreamBoundaryProps = { children: null, stream: 'sidebar' }
// @ts-expect-error StreamBoundary priority prop was removed
const badStreamBoundaryPriority: StreamBoundaryProps = { children: null, priority: 'high' }
// @ts-expect-error invalid HydrationStrategy literal
const badHydrationStrategy: HydrationStrategy = 'manual'
// @ts-expect-error invalid MiddlewareResult discriminant
const badMiddlewareResult: MiddlewareResult = { type: 'allow' }
// @ts-expect-error route cannot specify both page and layout
const badRoute: Route = { path: '/', page: 'pages/home', layout: 'layouts/root', children: [] }
// @ts-expect-error invalid ActionResult without boolean success
const badActionResult: ActionResult = { success: 'yes' }

void [
    router,
    layoutBuilder,
    routeBuilder,
    layoutRoute,
    apiConfig,
    configType,
    loadedConfig,
    configAlias,
    resolved,
    ref,
    brandedConfig,
    unbrandedConfig,
    brandOfConfig,
    rootBranded,
    rootUnbranded,
    routeParamValue,
    uuidValue,
    rootUuidValue,
    emailValue,
    slugValue,
    validators,
    pageConfig,
    rootPageConfig,
    pageParams,
    pageMetadata,
    layoutProps,
    configContext,
    configExport,
    routeValue,
    routerConfig,
    routeResult,
    navigationState,
    middleware,
    middlewareContext,
    middlewareResult,
    apiContext,
    apiHandler,
    apiRoute,
    apiHydrationStrategy,
    detectedIsland,
    detectionOptions,
    pageProps,
    serverPageProps,
    serverMiddlewareContext,
    serverPageParams,
    serverPageMetadata,
    serverPageConfig,
    serverLayoutProps,
    serverConfigContext,
    serverConfigExport,
    serverMiddleware,
    serverMiddlewareResult,
    serverRouteResult,
    serverRouterConfig,
    securityHeadersOptions,
    originValidationOptions,
    sessionCookieOptions,
    serverCacheOptions,
    cookieOptions,
    actionArgs,
    actionResult,
    routeDefinition,
    pageModule,
    routingConfig,
    serverConfig,
    securityConfig,
    headProps,
    bodyProps,
    streamBoundaryProps,
    hydrationStrategy,
    locationValue,
    clientNavigationState,
    clientPageParams,
    linkProps,
    rootLinkProps,
    imageProps,
    rootImageProps,
    islandProps,
    rootIslandProps,
    errProps,
    errFallback,
    errorBoundaryProps,
    rootErrorBoundaryProps,
    asyncErrorBoundaryProps,
    rootAsyncErrorBoundaryProps,
    routeErrorBoundaryProps,
    rootRouteErrorBoundaryProps,
    pluginOptions,
    boundaryValidatorOptions,
    viteLoaded,
    nodeOptions,
    vercelOptions,
    cloudflareOptions,
    cacheOptions,
    queryOptions,
    configErrors,
    version,
    badEmailFromUuid,
    badUuidFromString,
    badBrandTag,
    badPageConfig,
    badStreamBoundaryStream,
    badStreamBoundaryPriority,
    badHydrationStrategy,
    badMiddlewareResult,
    badRoute,
    badActionResult,
    Head,
    Body,
    StreamBoundary,
    Link,
    Image,
    Island,
    ErrorBoundary,
    AsyncErrorBoundary,
    RouteErrorBoundary,
    registerHydrationStrategy,
    navigate,
    prefetch,
    onNavigate,
    isReady,
    getNavigationState,
    onNavigationStateChange,
    useNavigationState,
    usePendingNavigation,
    usePageView,
    useNavigationTiming,
    usePreloadLinks,
    useParams,
    usePathname,
    useLocation,
    useSearchParams,
    useHash,
    trackVitals,
    z,
    getRequest,
    matchRoute,
    applySecurityHeaders,
    getSecurityHeaders,
    hstsForEnv,
    csrfProtection,
    validateRequestOrigin,
    validateCsrfToken,
    verifyCsrfToken,
    generateCsrfToken,
    generateSignedCsrfToken,
    setCsrfCookie,
    escapeHtml,
    sanitizeUrl,
    sanitizeFilename,
    createSessionCookie,
    expireSessionCookie,
    readSessionToken,
    generateSessionToken,
    hashSessionToken,
    sessionCookieName,
    SESSION_COOKIE_BASE,
    SESSION_MAX_AGE,
    parseCookies,
    serializeCookie,
    redirect,
    json,
    parseFormData,
    validationError,
    HttpError,
    isHttpError,
    unstable_cache,
    createRouter,
    HedhopRouter,
    requestContext,
    setContextStorage,
    cachedFetch,
    cachedOperation,
    stableStringify,
    cache,
    MemoryCache,
    defineCache,
    createTypedCache,
    query,
    optimistic,
    invalidate,
    clearQueries,
    subscribeQuery,
    loadHedhopConfig,
    hedhop,
    boundaryValidator,
    loadHedhopConfigWithMeta,
    createNodeServer,
    vercel,
    cloudflare,
    pkg.version,
]
