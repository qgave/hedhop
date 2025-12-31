export interface SecurityHeadersOptions {
    contentSecurityPolicy?: string | false
    frameOptions?: 'DENY' | 'SAMEORIGIN' | false
    referrerPolicy?: string | false
    permissionsPolicy?: string | false
    hsts?: string | false
    contentTypeOptions?: boolean
    dnsPrefetchControl?: boolean
    downloadOptions?: boolean
}

export class SecurityPolicyBuilder {
    private headers = new Map<string, string>()

    constructor(options: SecurityHeadersOptions = {}) {
        this.applyDefaults()
        this.override(options)
    }

    private applyDefaults() {
        this.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
        this.headers.set('X-Frame-Options', 'DENY')
        this.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
        this.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()')
        this.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
        this.headers.set('X-Content-Type-Options', 'nosniff')
        this.headers.set('X-DNS-Prefetch-Control', 'off')
        this.headers.set('X-Download-Options', 'noopen')
    }

    private override(options: SecurityHeadersOptions) {
        if (options.contentSecurityPolicy === false) this.headers.delete('Content-Security-Policy')
        else if (options.contentSecurityPolicy) this.headers.set('Content-Security-Policy', options.contentSecurityPolicy)

        if (options.frameOptions === false) this.headers.delete('X-Frame-Options')
        else if (options.frameOptions) this.headers.set('X-Frame-Options', options.frameOptions)

        if (options.referrerPolicy === false) this.headers.delete('Referrer-Policy')
        else if (options.referrerPolicy) this.headers.set('Referrer-Policy', options.referrerPolicy)

        if (options.permissionsPolicy === false) this.headers.delete('Permissions-Policy')
        else if (options.permissionsPolicy) this.headers.set('Permissions-Policy', options.permissionsPolicy)

        if (options.hsts === false) this.headers.delete('Strict-Transport-Security')
        else if (options.hsts) this.headers.set('Strict-Transport-Security', options.hsts)

        if (options.contentTypeOptions === false) this.headers.delete('X-Content-Type-Options')
        if (options.dnsPrefetchControl === false) this.headers.delete('X-DNS-Prefetch-Control')
        if (options.downloadOptions === false) this.headers.delete('X-Download-Options')
    }

    build(): Record<string, string> {
        return Object.fromEntries(this.headers)
    }

    apply(response: Response): Response {
        const newHeaders = new Headers(response.headers)
        for (const [key, value] of this.headers) {
            newHeaders.set(key, value)
        }

        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders
        })
    }
}

export function applySecurityHeaders(
    response: Response,
    options: SecurityHeadersOptions = {}
): Response {
    return new SecurityPolicyBuilder(options).apply(response)
}

export function getSecurityHeaders(options: SecurityHeadersOptions = {}): Record<string, string> {
    return new SecurityPolicyBuilder(options).build()
}

