import { describe, expect, it } from 'vitest'
import { HedhopConfigError as SchemaConfigError, parseConfig } from '../../../src/config/schema'

const runtimeExports = async (specifier: string): Promise<string[]> => {
    const mod = await import(specifier) as Record<string, unknown>
    return Object.keys(mod).sort()
}

const expectedRuntimeExports = {
    '../../../src/public/api': [
        'HedhopConfigError', 'LayoutBuilder', 'RouteBuilder', 'Router', 'VERSION',
        'brand', 'createTypeGuard', 'defaults', 'defineConfig', 'getNavigationState',
        'isReady', 'layout', 'moduleRef', 'navigate', 'onNavigate',
        'onNavigationStateChange', 'prefetch', 'registerHydrationStrategy', 'route',
        'routeParam', 'unbrand', 'useNavigationState', 'useNavigationTiming',
        'usePageView', 'useParams', 'usePathname', 'usePendingNavigation',
        'usePreloadLinks', 'validateEmail', 'validateSlug', 'validateUUID', 'z',
    ],
    '../../../src/public/config': [
        'HedhopConfigError', 'defaults', 'defineConfig', 'loadHedhopConfig',
    ],
    '../../../src/public/data': [
        'MemoryCache', 'cache', 'cachedFetch', 'cachedOperation', 'clearQueries',
        'createTypedCache', 'defineCache', 'invalidate', 'optimistic', 'query',
        'stableStringify', 'subscribeQuery',
    ],
    '../../../src/public/client': [
        'announceRoute', 'getNavigationState', 'getReactRoot',
        'globalDelegator', 'initNavigation', 'isReady', 'navigate',
        'onNavigate', 'onNavigationStateChange', 'prefetch', 'setCurrentParams',
        'setReactRoot', 'trackVitals', 'updateDocumentMeta', 'useHash', 'useLocation',
        'useNavigationState', 'useParams', 'usePathname', 'usePendingNavigation',
        'useSearchParams',
    ],
    '../../../src/public/server': [
        'HedhopRouter', 'HttpError', 'SESSION_COOKIE_BASE', 'SESSION_MAX_AGE',
        'applySecurityHeaders', 'cache', 'createAttributeStripTransform',
        'createDoctypeTransform', 'createHeadScriptTransform',
        'createHtmlDocumentTransform', 'createHtmlNormalizeTransform', 'createRouter',
        'createSessionCookie', 'csrfProtection', 'escapeHtml', 'expireSessionCookie',
        'generateCsrfToken', 'generateNonce', 'generateSessionToken',
        'generateSignedCsrfToken', 'getCsrfTokenFromRequest', 'getNonce', 'getRequest',
        'getRouterConfig', 'getSecurityHeaders', 'hashSessionToken', 'hstsForEnv',
        'initRouter', 'isHttpError', 'json', 'matchRoute', 'parseCookies',
        'parseFormData', 'readSessionToken', 'redirect', 'requestContext',
        'resolveConfig', 'runWithNonce', 'sanitizeFilename', 'sanitizeUrl',
        'serializeCookie', 'sessionCookieName', 'setContextStorage', 'setCsrfCookie',
        'setModuleLoader', 'unstable_cache', 'validateCsrfToken',
        'validateRequestOrigin', 'validationError', 'verifyCsrfToken',
    ],
    '../../../src/public/components': [
        'AsyncErrorBoundary', 'ErrorBoundary', 'Image', 'Island', 'Link',
        'RouteErrorBoundary',
    ],
    '../../../src/public/vite': [
        'boundaryValidator', 'default', 'hedhop', 'loadHedhopConfig',
        'loadHedhopConfigWithMeta',
    ],
    '../../../src/index': [
        'AsyncErrorBoundary', 'Body', 'ErrorBoundary', 'Head', 'HedhopConfigError',
        'Image', 'Island', 'LayoutBuilder', 'Link', 'RouteBuilder',
        'RouteErrorBoundary', 'Router', 'StreamBoundary', 'VERSION', 'brand',
        'createTypeGuard', 'defaults', 'defineConfig', 'getNavigationState',
        'isReady', 'layout', 'moduleRef', 'navigate', 'onNavigate',
        'onNavigationStateChange', 'prefetch', 'registerHydrationStrategy', 'route',
        'routeParam', 'unbrand', 'useNavigationState', 'useNavigationTiming',
        'usePageView', 'useParams', 'usePathname', 'usePendingNavigation',
        'usePreloadLinks', 'validateEmail', 'validateSlug', 'validateUUID', 'z',
    ],
} as const

describe('public API surface', () => {
    for (const [specifier, expected] of Object.entries(expectedRuntimeExports)) {
        it(`keeps the runtime export list of ${specifier}`, async () => {
            expect(await runtimeExports(specifier)).toEqual([...expected])
        })
    }

    it('exports the documented HedhopConfigError class from every public config entrypoint', async () => {
        const [configEntry, apiEntry, rootEntry] = await Promise.all([
            import('../../../src/public/config'),
            import('../../../src/public/api'),
            import('../../../src/index'),
        ])

        expect(configEntry.HedhopConfigError).toBe(SchemaConfigError)
        expect(apiEntry.HedhopConfigError).toBe(SchemaConfigError)
        expect(rootEntry.HedhopConfigError).toBe(SchemaConfigError)

        let thrown: unknown
        try {
            parseConfig({ unknownKey: true })
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(configEntry.HedhopConfigError)
        expect((thrown as InstanceType<typeof configEntry.HedhopConfigError>).code).toBe('HEDHOP_E1001')
    })
})
