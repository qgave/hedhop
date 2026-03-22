export interface SecurityHeadersOptions {
    contentSecurityPolicy?: string | false
    contentSecurityPolicyReportOnly?: string | false
    frameOptions?: 'DENY' | 'SAMEORIGIN' | false
    referrerPolicy?: string | false
    permissionsPolicy?: string | false
    hsts?: string | false
    contentTypeOptions?: boolean
    dnsPrefetchControl?: boolean
    downloadOptions?: boolean
    crossOriginOpenerPolicy?: string | false
    crossOriginResourcePolicy?: string | false
    nonce?: string
    cspMode?: 'report-only' | 'enforce' | 'off'
    /** Extra or overriding CSP directives; `false` removes a default directive. */
    cspDirectives?: Record<string, string | false>
    /** Adds `report-uri <url>` to the generated CSP. */
    reportUri?: string
    /** Adds `report-to <group>` to the generated CSP. */
    reportTo?: string
    /** Adds a `Reporting-Endpoints` header from `{ group: endpointUrl }`. */
    reportingEndpoints?: Record<string, string>
    /** Trusted Types: `true` adds require-trusted-types-for 'script'; a string also adds trusted-types <policies>. */
    trustedTypes?: boolean | string
}

const DIRECTIVE_NAME_PATTERN = /^[a-zA-Z0-9-]+$/

const sanitizeDirectiveValue = (value: string): string =>
    value.split(/[\r\n;]/, 1)[0].trim()

const defaultCsp = (options: SecurityHeadersOptions): string => {
    const scriptSrc = options.nonce
        ? `'self' 'nonce-${options.nonce}' 'strict-dynamic'`
        : "'self' 'unsafe-inline'"

    const directives = new Map<string, string>([
        ['default-src', "'self'"],
        ['script-src', scriptSrc],
        ['style-src', "'self' 'unsafe-inline'"],
        ['img-src', "'self' data: https:"],
        ['font-src', "'self' data:"],
        ['connect-src', "'self'"],
        ['object-src', "'none'"],
        ['base-uri', "'self'"],
        ['form-action', "'self'"],
        ['frame-ancestors', "'none'"],
    ])

    if (options.reportUri) {
        const value = sanitizeDirectiveValue(options.reportUri)
        if (value) directives.set('report-uri', value)
    }
    if (options.reportTo) {
        const value = sanitizeDirectiveValue(options.reportTo)
        if (value) directives.set('report-to', value)
    }
    if (options.trustedTypes) {
        directives.set('require-trusted-types-for', "'script'")
        if (typeof options.trustedTypes === 'string') {
            const value = sanitizeDirectiveValue(options.trustedTypes)
            if (value) directives.set('trusted-types', value)
        }
    }
    for (const [name, value] of Object.entries(options.cspDirectives ?? {})) {
        const directive = name.trim()
        if (!DIRECTIVE_NAME_PATTERN.test(directive)) continue
        if (value === false) directives.delete(directive)
        else directives.set(directive, sanitizeDirectiveValue(value))
    }

    return [...directives]
        .map(([name, value]) => value ? `${name} ${value}` : name)
        .join('; ')
}

const setOrDelete = (headers: Map<string, string>, name: string, value: string | false | undefined): void => {
    if (value === false) headers.delete(name)
    else if (value) headers.set(name, value)
}

const reportingEndpointsHeader = (endpoints: Record<string, string> | undefined): string | null => {
    if (!endpoints) return null
    const parts = Object.entries(endpoints)
        .filter(([name, url]) => /^[a-zA-Z0-9_-]+$/.test(name) && typeof url === 'string' && url.length > 0)
        .map(([name, url]) => `${name}="${url.replace(/["\r\n]/g, '')}"`)
    return parts.length > 0 ? parts.join(', ') : null
}

class SecurityPolicyBuilder {
    private headers = new Map<string, string>()

    constructor(options: SecurityHeadersOptions = {}) {
        this.applyDefaults(options)
        this.override(options)
    }

    private applyDefaults(options: SecurityHeadersOptions) {
        if (options.cspMode !== 'off') {
            const csp = defaultCsp(options)
            if (options.cspMode === 'enforce') {
                this.headers.set('Content-Security-Policy', csp)
            } else {
                this.headers.set('Content-Security-Policy-Report-Only', csp)
            }
        }
        const reportingEndpoints = reportingEndpointsHeader(options.reportingEndpoints)
        if (reportingEndpoints) this.headers.set('Reporting-Endpoints', reportingEndpoints)
        this.headers.set('X-Frame-Options', 'DENY')
        this.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
        this.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
        this.headers.set('X-Content-Type-Options', 'nosniff')
        this.headers.set('X-DNS-Prefetch-Control', 'off')
        this.headers.set('X-Download-Options', 'noopen')
        this.headers.set('Cross-Origin-Opener-Policy', 'same-origin')
        this.headers.set('Cross-Origin-Resource-Policy', 'same-origin')
    }

    private override(options: SecurityHeadersOptions) {
        setOrDelete(this.headers, 'Content-Security-Policy', options.contentSecurityPolicy)
        setOrDelete(this.headers, 'Content-Security-Policy-Report-Only', options.contentSecurityPolicyReportOnly)
        setOrDelete(this.headers, 'X-Frame-Options', options.frameOptions)
        setOrDelete(this.headers, 'Referrer-Policy', options.referrerPolicy)
        setOrDelete(this.headers, 'Permissions-Policy', options.permissionsPolicy)
        setOrDelete(this.headers, 'Strict-Transport-Security', options.hsts)
        setOrDelete(this.headers, 'Cross-Origin-Opener-Policy', options.crossOriginOpenerPolicy)
        setOrDelete(this.headers, 'Cross-Origin-Resource-Policy', options.crossOriginResourcePolicy)

        if (options.contentTypeOptions === false) this.headers.delete('X-Content-Type-Options')
        if (options.dnsPrefetchControl === false) this.headers.delete('X-DNS-Prefetch-Control')
        if (options.downloadOptions === false) this.headers.delete('X-Download-Options')
    }

    build(): Record<string, string> {
        return Object.fromEntries(this.headers)
    }

    apply(response: Response): Response {
        const headers = new Headers(response.headers)
        const source = response.headers as Headers & { getSetCookie?: () => string[] }
        const setCookies = typeof source.getSetCookie === 'function' ? source.getSetCookie() : null

        for (const [key, value] of this.headers) headers.set(key, value)

        // Headers folds multiple Set-Cookie values: keep getSetCookie() when available, else leave the copied header alone
        if (setCookies !== null) headers.delete('set-cookie')
        const secured = new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
        })
        if (setCookies !== null) {
            for (const cookie of setCookies) secured.headers.append('Set-Cookie', cookie)
        }
        return secured
    }
}

export const applySecurityHeaders = (
    response: Response,
    options: SecurityHeadersOptions = {}
): Response => new SecurityPolicyBuilder(options).apply(response)

export const getSecurityHeaders = (options: SecurityHeadersOptions = {}): Record<string, string> =>
    new SecurityPolicyBuilder(options).build()

export const hstsForEnv = (): string | false =>
    process.env.HEDHOP_HTTPS === '1'
        ? 'max-age=31536000; includeSubDomains'
        : false
