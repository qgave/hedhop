export {
    matchRoute,
    initRouter,
    setModuleLoader,
    resolveConfig,
    getRouterConfig,
    createRouter,
    HedhopRouter,
} from './runtime/core';

export { createDoctypeTransform } from './engine/rendering/ssr/transform';

export {
    defineCache as unstable_cache,
    cache,
} from './engine/data';
export type { CacheOptions } from './engine/data';

export {
    applySecurityHeaders,
    getSecurityHeaders,
    generateCsrfToken,
    verifyCsrfToken,
    validateCsrfToken,
    csrfProtection,
    escapeHtml,
    sanitizeUrl,
    sanitizeFilename,
} from './features/security';
export type { SecurityHeadersOptions } from './features/security';

export type {
    RouteResult,
    RouterConfig,
    PageProps,
    PageParams,
    LayoutProps,
    PageMetadata,
    PageConfig,
    ConfigContext,
    ConfigExport,
    SSRStrategy,
    RouteDefinition,
    PageModule,
    Middleware,
    MiddlewareContext,
    MiddlewareResult,
} from './api/types';

export { requestContext, getRequest, setContextStorage } from './runtime/core/context';

export { parseCookies, serializeCookie } from './shared/utils';
export { redirect, json, parseFormData, validationError } from './shared/utils';
export type { CookieOptions, ActionArgs, ActionResult } from './shared/utils';

export { HttpError, isHttpError } from './shared/errors';
