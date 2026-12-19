import {
    AsyncErrorBoundary,
    Body,
    ErrorBoundary,
    Head,
    HedhopConfigError,
    Image,
    Island,
    Link,
    RouteErrorBoundary,
    Router,
    StreamBoundary,
    VERSION,
    defaults,
    defineConfig,
    layout,
    navigate,
    prefetch,
    route,
    useNavigationState,
    useParams,
    usePathname,
    type HedhopConfig,
    type PageConfig,
} from 'hedhop'
import {
    getNavigationState,
    globalDelegator,
    isReady,
    useHash,
    useLocation,
    useSearchParams,
    type HydrationStrategy,
    type NavigationState,
} from 'hedhop/client'
import {
    applySecurityHeaders,
    createSessionCookie,
    getRequest,
    hashSessionToken,
    matchRoute,
    type PageProps,
} from 'hedhop/server'
import {
    AsyncErrorBoundary as ComponentAsyncErrorBoundary,
    ErrorBoundary as ComponentErrorBoundary,
    Image as ComponentImage,
    Island as ComponentIsland,
    Link as ComponentLink,
    RouteErrorBoundary as ComponentRouteErrorBoundary,
    type LinkProps,
} from 'hedhop/components'
import {
    MemoryCache,
    cache,
    cachedFetch,
    cachedOperation,
    clearQueries,
    createTypedCache,
    defineCache,
    invalidate,
    optimistic,
    query,
    stableStringify,
    subscribeQuery,
    type CacheOptions,
    type QueryOptions,
} from 'hedhop/data'
import {
    defaults as configDefaults,
    defineConfig as configDefineConfig,
    HedhopConfigError as ConfigHedhopConfigError,
    loadHedhopConfig,
    type Config,
    type ResolvedConfig,
} from 'hedhop/config'
import {
    moduleRef,
    HedhopConfigError as ApiHedhopConfigError,
    type ModuleRef,
} from 'hedhop/api'
import hedhopPlugin, { hedhop, loadHedhopConfigWithMeta, type HedhopPluginOptions } from 'hedhop/vite'
import { createNodeServer, type NodeAdapterOptions } from 'hedhop/adapters/node'
import vercel, { type VercelAdapterOptions } from 'hedhop/adapters/vercel'
import cloudflare, { type CloudflareAdapterOptions } from 'hedhop/adapters/cloudflare'
import pkg from 'hedhop/package.json' with { type: 'json' }

const router = new Router()
router.map(route('/').page('pages/home'))

const config: HedhopConfig = { routing: { base: '/' } }
const pageConfig: PageConfig = { meta: { title: 'Home' } }
const resolved: ResolvedConfig = defaults({ mode: 'development', command: 'serve' })
const configAlias: Config = configDefineConfig({ routing: { base: '/' } })
const ref: ModuleRef = moduleRef('pages/home')
const pluginOptions: HedhopPluginOptions = {}
const linkProps: LinkProps = { href: '/', children: 'Home' }
const navigationState: NavigationState = getNavigationState()
const hydrationStrategy: HydrationStrategy | undefined = undefined
const pageProps: PageProps | undefined = undefined
const nodeOptions: NodeAdapterOptions = { port: 0 }
const vercelOptions: VercelAdapterOptions = { runtime: 'nodejs24.x' }
const cloudflareOptions: CloudflareAdapterOptions = { name: 'app' }
const cacheOptions: CacheOptions = { scope: 'global' }
const queryOptions: QueryOptions = { cacheKey: 'home' }
const configErrors = [HedhopConfigError, ConfigHedhopConfigError, ApiHedhopConfigError]

void [
    AsyncErrorBoundary,
    Body,
    ErrorBoundary,
    Head,
    Image,
    Island,
    Link,
    RouteErrorBoundary,
    Router,
    StreamBoundary,
    VERSION,
    defaults,
    defineConfig,
    layout,
    navigate,
    prefetch,
    route,
    useNavigationState,
    useParams,
    usePathname,
    config,
    pageConfig,
    resolved,
    configAlias,
    ref,
    pluginOptions,
    linkProps,
    navigationState,
    hydrationStrategy,
    pageProps,
    nodeOptions,
    vercelOptions,
    cloudflareOptions,
    cacheOptions,
    queryOptions,
    configErrors,
    ComponentAsyncErrorBoundary,
    ComponentErrorBoundary,
    ComponentImage,
    ComponentIsland,
    ComponentLink,
    ComponentRouteErrorBoundary,
    globalDelegator,
    isReady,
    useHash,
    useLocation,
    useSearchParams,
    applySecurityHeaders,
    createSessionCookie,
    getRequest,
    hashSessionToken,
    matchRoute,
    MemoryCache,
    cache,
    cachedFetch,
    cachedOperation,
    clearQueries,
    createTypedCache,
    defineCache,
    invalidate,
    optimistic,
    query,
    stableStringify,
    subscribeQuery,
    configDefaults,
    loadHedhopConfig,
    hedhopPlugin,
    hedhop,
    loadHedhopConfigWithMeta,
    createNodeServer,
    vercel,
    cloudflare,
    pkg.version,
]
