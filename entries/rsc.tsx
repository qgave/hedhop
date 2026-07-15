// RSC request handler: resolves the app, matches routes and renders RSC/HTML.
import {
    renderToReadableStream,
    createTemporaryReferenceSet,
    decodeReply,
    loadServerAction,
    decodeAction,
    decodeFormState,
    setResourceOptionsCallback,
} from '@vitejs/plugin-rsc/rsc/server'
import { AsyncLocalStorage } from 'node:async_hooks'
import actionManifest from 'virtual:hedhop/action-manifest'
import type { PageModule } from 'hedhop/server'
import {
    setContextStorage,
    getNonce,
    hstsForEnv,
} from 'hedhop/server'
import {
    createRscHandler,
    type ServerActionRuntime,
    type SSREntry,
    type UserAppModule,
} from '#entry-runtime/rsc'

setContextStorage(new AsyncLocalStorage())
setResourceOptionsCallback(() => ({ nonce: getNonce() }))

const pageModules = import.meta.glob<PageModule>([
    '/src/pages/**/*.ts',
    '/src/pages/**/*.tsx',
    '/src/pages/**/*.js',
    '/src/pages/**/*.jsx',
], { eager: false })
const layoutModules = import.meta.glob<PageModule>([
    '/src/layouts/**/*.ts',
    '/src/layouts/**/*.tsx',
    '/src/layouts/**/*.js',
    '/src/layouts/**/*.jsx',
], { eager: false })
const componentModules = import.meta.glob<PageModule>([
    '/src/components/**/*.ts',
    '/src/components/**/*.tsx',
    '/src/components/**/*.js',
    '/src/components/**/*.jsx',
], { eager: false })

const loadUserApp = async (): Promise<UserAppModule> => {
    // user app lives at <project-root>/src/app.tsx; no path alias, Vite resolves '/src/...' from the project root
    // @ts-expect-error -- resolved by the host app's /src/app module at build time.
    return await import('/src/app')
}

const actionRuntime: ServerActionRuntime = {
    createTemporaryReferenceSet,
    decodeReply,
    loadServerAction,
    decodeAction,
    decodeFormState,
}

const runtime = createRscHandler({
    loadUserApp,
    pageModules,
    layoutModules,
    componentModules,
    actionManifest,
    loadSsrModule: () => import.meta.viteRsc.loadModule<SSREntry>('ssr', 'index'),
    renderToReadableStream,
    actionRuntime,
    security: {
        hsts: hstsForEnv(),
        cspMode: __HEDHOP_CSP_MODE__,
    },
    dev: import.meta.env?.DEV ?? false,
    prod: import.meta.env?.PROD ?? false,
    base: __HEDHOP_BASE__,
    trailingSlash: __HEDHOP_TRAILING_SLASH__,
    streaming: __HEDHOP_STREAMING__,
    ssrTimeout: __HEDHOP_SSR_TIMEOUT__,
    allowedOrigins: __HEDHOP_ALLOWED_ORIGINS__,
    trustSameSite: __HEDHOP_TRUST_SAME_SITE__,
    exemptPaths: __HEDHOP_EXEMPT_PATHS__,
})

export default async function handler(request: Request): Promise<Response> {
    return runtime.handle(request)
}

if (import.meta.hot) {
    import.meta.hot.accept(() => {
        runtime.reset()
    })
}
