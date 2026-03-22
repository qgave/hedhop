import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { serializeCookie } from '../shared/utils/cookies';
import {
    compileExemptPath,
    matchesCompiledExemptPath,
    type CompiledExemptPath,
} from '../shared/utils/exempt-path';
import { isProduction } from './environment';

const CSRF_TOKEN_LENGTH = 32;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_COOKIE = 'hedhop_csrf';

/** @internal */
export const isOriginExemptPath = (
    pathname: string,
    exemptPaths: readonly string[] | undefined
): boolean => {
    if (!exemptPaths || exemptPaths.length === 0) return false
    const compiled = exemptPaths
        .map((pattern) => compileExemptPath(pattern))
        .filter((entry): entry is CompiledExemptPath => entry !== null)
    return compiled.some((entry) => matchesCompiledExemptPath(pathname, entry))
}

const csrfCookieName = (): string => isProduction() ? `__Host-${CSRF_COOKIE}` : CSRF_COOKIE;

const getSecret = (): string => {
    const secret = process.env.CSRF_SECRET;
    if (secret && secret.length >= 32) return secret;
    if (isProduction()) {
        throw new Error('[Hedhop] CSRF_SECRET environment variable required (>=32 chars)');
    }
    return 'dev-only-csrf-secret-do-not-use-in-production-12345';
};

const sign = (value: string): string => createHmac('sha256', getSecret()).update(value).digest('hex');

export const generateCsrfToken = (): string =>
    randomBytes(CSRF_TOKEN_LENGTH).toString('hex');

export const generateSignedCsrfToken = (sessionId = ''): string => {
    const token = generateCsrfToken();
    return `${token}.${sign(`${token}.${sessionId}`)}`;
};

const HEX_SIGNATURE_PATTERN = /^[0-9a-f]{64}$/;

export const verifyCsrfToken = (signedToken: string, sessionId = ''): boolean => {
    const parts = signedToken.split('.');
    if (parts.length !== 2) return false;
    const [token, signature] = parts;
    if (!token || !signature) return false;
    if (!HEX_SIGNATURE_PATTERN.test(signature)) return false;

    const expected = sign(`${token}.${sessionId}`);
    const signatureBuffer = Buffer.from(signature, 'hex');
    const expectedBuffer = Buffer.from(expected, 'hex');

    if (signatureBuffer.length !== expectedBuffer.length) return false;
    return timingSafeEqual(signatureBuffer, expectedBuffer);
};

export const getCsrfTokenFromRequest = (request: Request): string | null => {
    return request.headers.get('X-CSRF-Token')
        ?? request.headers.get('X-XSRF-Token');
};

const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

const parseHttpUrl = (value: string | null | undefined): URL | null => {
    if (!value) return null;
    try {
        const url = new URL(value);
        return HTTP_PROTOCOLS.has(url.protocol) ? url : null;
    } catch {
        return null;
    }
};

const normalizeOrigin = (value: string): string | null => parseHttpUrl(value)?.origin ?? null;

const normalizeHostForProtocol = (host: string, protocol: string): string => {
    try {
        return new URL(`${protocol}//${host}`).host.toLowerCase();
    } catch {
        return host.toLowerCase();
    }
};

/** @internal */
export const isSameOrigin = (
    candidate: string,
    host: string | null | undefined,
    protocol?: string
): boolean => {
    if (!host) return false;
    const candidateUrl = parseHttpUrl(candidate);
    if (!candidateUrl) return false;
    if (protocol && candidateUrl.protocol !== protocol) return false;
    const expectedHost = protocol
        ? normalizeHostForProtocol(host, protocol)
        : host.toLowerCase();
    return candidateUrl.host.toLowerCase() === expectedHost;
};

export interface OriginValidationOptions {
    allowedOrigins?: string[];
    requireOrigin?: boolean;
    /** Allow sibling subdomains for state-changing requests. Defaults to false. */
    trustSameSite?: boolean;
    /** Explicit route/API opt-out list safe only when protected by another auth mechanism. */
    exemptPaths?: string[];
}

const matchesOriginList = (
    candidateOrigin: string,
    candidate: string,
    entries: string[] | undefined
): boolean => Boolean(entries?.some((entry) => {
    const normalized = normalizeOrigin(entry);
    return normalized ? candidateOrigin === normalized : candidate === entry;
}));

const matchesExpectedOrigin = (
    candidateOrigin: string,
    candidate: string,
    expectedOrigin: string | undefined
): boolean => {
    if (!expectedOrigin) return false;
    const normalized = normalizeOrigin(expectedOrigin);
    return normalized ? candidateOrigin === normalized : candidate === expectedOrigin;
};

const normalizeHostname = (hostname: string): string =>
    hostname.toLowerCase().replace(/\.$/, '');

const parseHostWithPort = (
    host: string,
    protocol: string
): { hostname: string; port: string } | null => {
    try {
        const url = new URL(`${protocol}//${host}`);
        return {
            hostname: normalizeHostname(url.hostname),
            port: url.port,
        };
    } catch {
        return null;
    }
};

const isTrustedSameSite = (
    candidateUrl: URL,
    host: string,
    fetchSite: string | null,
    trustSameSite: boolean | undefined,
    protocol?: string
): boolean => {
    if (!trustSameSite || fetchSite !== 'same-site') return false;
    if (protocol && candidateUrl.protocol !== protocol) return false;
    const requestHost = parseHostWithPort(host, protocol ?? candidateUrl.protocol);
    if (!requestHost) return false;
    const candidateHost = normalizeHostname(candidateUrl.hostname);
    // compare effective ports (URL turns default ports into "")
    if (candidateUrl.port !== requestHost.port) return false;
    if (candidateHost === requestHost.hostname) return true;
    // IPv6 literals have no subdomains; exact match only
    if (candidateHost.startsWith('[') || requestHost.hostname.startsWith('[')) return false;
    // sibling/parent subdomains only when trustSameSite is enabled
    return candidateHost.endsWith(`.${requestHost.hostname}`) ||
        requestHost.hostname.endsWith(`.${candidateHost}`);
};

export const validateRequestOrigin = (
    request: Request,
    options: OriginValidationOptions = {}
): boolean => {
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

    try {
        const pathname = new URL(request.url).pathname;
        if (isOriginExemptPath(pathname, options.exemptPaths)) return true;
    } catch {
        // invalid request URL: still runs the strict origin checks below
    }

    const origin = request.headers.get('origin');
    if (origin === 'null') return false;

    const fetchSite = request.headers.get('sec-fetch-site');
    const candidate = origin || request.headers.get('referer');
    if (!candidate) {
        if (fetchSite === 'cross-site') return false;
        if (fetchSite === 'same-site' && !options.trustSameSite) return false;
        return !options.requireOrigin;
    }

    const candidateUrl = parseHttpUrl(candidate);
    if (!candidateUrl) return false;

    // explicit allowlists (incl. HEDHOP_ORIGIN) still allow intentional cross-origin flows despite Fetch Metadata
    if (matchesExpectedOrigin(candidateUrl.origin, candidate, process.env.HEDHOP_ORIGIN)) return true;
    if (matchesOriginList(candidateUrl.origin, candidate, options.allowedOrigins)) return true;

    if (fetchSite === 'cross-site') return false;
    if (fetchSite === 'same-site' && !options.trustSameSite) return false;

    const requestUrl = parseHttpUrl(request.url);
    const host = request.headers.get('host') || requestUrl?.host || null;
    if (!host) return false;

    const protocol = requestUrl?.protocol;
    if (isSameOrigin(candidate, host, protocol)) return true;
    return isTrustedSameSite(candidateUrl, host, fetchSite, options.trustSameSite, protocol);
};

export const validateCsrfToken = (request: Request, sessionId = ''): boolean => {
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

    const token = getCsrfTokenFromRequest(request);
    return token ? verifyCsrfToken(token, sessionId) : false;
};

export const csrfProtection = async (
    request: Request,
    handler: (request: Request) => Promise<Response>,
    options: OriginValidationOptions & { requireToken?: boolean; sessionId?: string } = {}
): Promise<Response> => {
    if (!validateRequestOrigin(request, options)) {
        return new Response('CSRF origin validation failed', { status: 403 });
    }

    if (options.requireToken || getCsrfTokenFromRequest(request)) {
        if (!validateCsrfToken(request, options.sessionId ?? '')) {
            return new Response('CSRF token validation failed', { status: 403 });
        }
    }

    return handler(request);
};

interface CsrfCookieOptions {
    sessionId?: string;
    token?: string;
}

export const setCsrfCookie = (response: Response, options: CsrfCookieOptions = {}): Response => {
    const token = options.token ?? generateSignedCsrfToken(options.sessionId ?? '');
    const headers = new Headers(response.headers);
    const parts = serializeCookie(csrfCookieName(), token, {
        path: '/',
        httpOnly: false,
        sameSite: 'Strict',
        secure: isProduction(),
    });

    headers.append('Set-Cookie', parts);
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
};
