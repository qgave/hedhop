export {
    matchRoute,
    initRouter,
    setModuleLoader,
    resolveConfig,
    getRouterConfig,
    createRouter,
    HedhopRouter,
} from '../router';

export {
    createAttributeStripTransform,
    createDoctypeTransform,
    createHeadScriptTransform,
    createHtmlNormalizeTransform,
    createHtmlDocumentTransform,
} from '../rendering';

export {
    defineCache as unstable_cache,
    cache,
} from '../data';
export type { CacheOptions } from '../data';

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
} from '../security';
export type { SecurityHeadersOptions, OriginValidationOptions, SessionCookieOptions } from '../security';
export {
    hstsForEnv,
    generateNonce,
    getNonce,
    runWithNonce,
    validateRequestOrigin,
    setCsrfCookie,
    getCsrfTokenFromRequest,
    generateSignedCsrfToken,
    sessionCookieName,
    generateSessionToken,
    hashSessionToken,
    readSessionToken,
    createSessionCookie,
    expireSessionCookie,
    SESSION_COOKIE_BASE,
    SESSION_MAX_AGE,
} from '../security';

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
    RouteDefinition,
    PageModule,
    Middleware,
    MiddlewareContext,
    MiddlewareResult,
} from '../types';

export { requestContext, getRequest, setContextStorage } from '../request';

export { parseCookies, serializeCookie } from '../shared/utils';
export { redirect, json, parseFormData, validationError } from '../shared/utils';
export type { CookieOptions, ActionArgs, ActionResult } from '../shared/utils';

export { HttpError, isHttpError } from '../shared/errors';
