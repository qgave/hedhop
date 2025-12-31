import { renderToReadableStream } from '@vitejs/plugin-rsc/rsc'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createRouter } from '../core/index'
import type { PageModule, RouterConfig, PageMetadata, HedhopRouter } from '../core/index'
import { requestContext, setContextStorage } from '../core/context'
import { isHttpError } from '../../shared/errors/index'

interface ViteRscRuntime {
    loadModule<T>(layer: string, id: string): Promise<T>
    loadBootstrapScriptContent(id: string): Promise<string>
}

interface SSREntry {
    handleSsr(rscStream: ReadableStream, meta?: PageMetadata): Promise<ReadableStream>
}

setContextStorage(new AsyncLocalStorage())

type UserAppModule = typeof import('@/app')

let userApp: UserAppModule | null = null
let router: HedhopRouter | null = null

async function getUserApp(): Promise<UserAppModule> {
    if (!userApp) {
        userApp = await import('@/app')
    }
    return userApp
}

const pageModules = import.meta.glob<PageModule>('/src/pages/**/*.tsx', { eager: false })
const layoutModules = import.meta.glob<PageModule>('/src/layouts/**/*.tsx', { eager: false })
const componentModules = import.meta.glob<PageModule>('/src/components/**/*.tsx', { eager: false })

async function loadPageModule(aliasPath: string): Promise<PageModule> {
    const actualPath = aliasPath
        .replace('@/', '/src/')
        .replace(/^([^.]+)$/, '$1.tsx')

    const loader = pageModules[actualPath] || layoutModules[actualPath] || componentModules[actualPath]
    if (!loader) {
        throw new Error(`[Hedhop] Module not found: ${aliasPath} (resolved to ${actualPath})`)
    }

    return await loader()
}

async function ensureInitialized(): Promise<void> {
    if (router) return

    console.log('[Hedhop RSC] Starting initialization...')
    console.log('[Hedhop RSC] pageModules:', Object.keys(pageModules).length)
    console.log('[Hedhop RSC] layoutModules:', Object.keys(layoutModules).length)

    const app = await getUserApp()
    const routerConfig = app.router
    console.log('[Hedhop RSC] router:', routerConfig ? 'loaded' : 'undefined')

    router = createRouter(
        routerConfig,
        loadPageModule,
        Object.keys(pageModules)
    )

    console.log('[Hedhop RSC] Initialization complete')
}

export default async function handler(request: Request): Promise<Response> {
    await ensureInitialized()

    if (!router) throw new Error('[Hedhop] Router failed to initialize')

    try {
        const url = new URL(request.url)

        let pathname = url.pathname
        const isRscRequest = pathname.endsWith('.rsc')
        if (isRscRequest) {
            pathname = pathname.slice(0, -4) || '/'
        }

        const result = await router.match(pathname, { url: url.href, request })

        return await requestContext.run({ request, config: result.config }, async () => {

            if (result.redirect) {
                const headers: HeadersInit = {
                    'Location': result.redirect.path,
                    ...(result.redirect.headers || {})
                }

                if (isRscRequest) {
                    const rscHeaders: Record<string, string> = { ...headers as Record<string, string> }
                    rscHeaders['X-Hedhop-Redirect'] = result.redirect.path
                    return new Response(null, { status: 200, headers: rscHeaders })
                }

                return new Response(null, { status: result.redirect.status, headers })
            }

            if (isRscRequest) {
                const rscStream = renderToReadableStream(result.component)
                const headers: HeadersInit = { 'Content-Type': 'text/x-component;charset=utf-8' }
                if (result.config.meta) headers['X-Hedhop-Meta'] = JSON.stringify(result.config.meta)
                return new Response(rscStream, { headers })
            }

            const { RootLayout } = await getUserApp()
            const fullDocument = <RootLayout>{result.component}</RootLayout>
            const rscStream = renderToReadableStream(fullDocument)
            const ssrEntry = await (import.meta.viteRsc as ViteRscRuntime).loadModule<SSREntry>('ssr', 'index')
            const htmlStream = await ssrEntry.handleSsr(rscStream, result.config.meta)
            return new Response(htmlStream, { headers: { 'Content-Type': 'text/html' } })
        })
    } catch (error) {
        if (isHttpError(error)) {
            const isDev = import.meta.env?.DEV ?? false
            const title = `${error.statusCode} - ${error.statusText}`
            const message = isDev && error.message ? error.message : error.statusText
            return new Response(
                `<!DOCTYPE html><html><body><h1>${title}</h1><p>${message}</p></body></html>`,
                { status: error.statusCode, headers: { 'Content-Type': 'text/html' } }
            )
        }

        console.error('[Hedhop] Unhandled server error:', error)
        console.error('[Hedhop] Error stack:', error instanceof Error ? error.stack : 'no stack')

        const isDev = import.meta.env?.DEV ?? false
        const message = isDev && error instanceof Error ? error.message : 'Internal Server Error'

        return new Response(
            `<!DOCTYPE html><html><body><h1>500 - Server Error</h1><p>${message}</p></body></html>`,
            {
                status: 500,
                headers: { 'Content-Type': 'text/html' }
            }
        )
    }
}

if (import.meta.hot) {
    import.meta.hot.accept(() => {
        router = null
        userApp = null
    })
}
