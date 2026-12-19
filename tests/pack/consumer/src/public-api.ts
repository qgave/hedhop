import {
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
    usePendingNavigation,
    usePreloadLinks,
    usePageView,
    z,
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
import { cachedFetch, cachedOperation, stableStringify } from 'hedhop/data'
import {
    defaults as configDefaults,
    defineConfig as configDefineConfig,
    HedhopConfigError,
    loadHedhopConfig,
    type Config,
    type ResolvedConfig,
} from 'hedhop/config'
import { moduleRef, type ModuleRef } from 'hedhop/api'
import hedhopPlugin, { hedhop, loadHedhopConfigWithMeta, type HedhopPluginOptions } from 'hedhop/vite'
import { createNodeServer, type NodeAdapterOptions } from 'hedhop/adapters/node'
import vercel, { type VercelAdapterOptions } from 'hedhop/adapters/vercel'
import cloudflare, { type CloudflareAdapterOptions } from 'hedhop/adapters/cloudflare'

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
const nodeOptions: NodeAdapterOptions = { port: 0 }
const vercelOptions: VercelAdapterOptions = { runtime: 'nodejs24.x' }
const cloudflareOptions: CloudflareAdapterOptions = { name: 'app' }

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
    usePendingNavigation,
    usePreloadLinks,
    usePageView,
    z,
    config,
    pageConfig,
    resolved,
    configAlias,
    ref,
    pluginOptions,
    linkProps,
    navigationState,
    hydrationStrategy,
    nodeOptions,
    vercelOptions,
    cloudflareOptions,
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
    cachedFetch,
    cachedOperation,
    stableStringify,
    configDefaults,
    HedhopConfigError,
    loadHedhopConfig,
    hedhopPlugin,
    hedhop,
    loadHedhopConfigWithMeta,
    createNodeServer,
    vercel,
    cloudflare,
]
