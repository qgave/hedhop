import { afterEach, describe, expect, it, vi } from 'vitest'
import { applySecurityHeaders, getSecurityHeaders, hstsForEnv } from '../../../src/security/headers'

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('security headers', () => {
    it('applies baseline headers and nonce CSP', async () => {
        const response = applySecurityHeaders(new Response('ok'), { nonce: 'abc123' })
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        expect(response.headers.get('x-frame-options')).toBe('DENY')
        expect(response.headers.get('content-security-policy-report-only')).toContain("nonce-abc123")
        expect(response.headers.get('content-security-policy-report-only')).toContain("'strict-dynamic'")
        expect(await response.text()).toBe('ok')
    })

    it('can enforce CSP instead of reporting it', () => {
        const response = applySecurityHeaders(new Response('ok'), {
            nonce: 'abc123',
            cspMode: 'enforce',
        })
        expect(response.headers.get('content-security-policy')).toContain("nonce-abc123")
        expect(response.headers.get('content-security-policy-report-only')).toBeNull()
    })

    it('can disable CSP entirely', () => {
        const response = applySecurityHeaders(new Response('ok'), {
            cspMode: 'off',
            cspDirectives: { 'img-src': "'none'" },
        })
        expect(response.headers.get('content-security-policy')).toBeNull()
        expect(response.headers.get('content-security-policy-report-only')).toBeNull()
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it('supports custom CSP directives, reporting, and Trusted Types', () => {
        const headers = getSecurityHeaders({
            nonce: 'abc123',
            cspMode: 'enforce',
            cspDirectives: {
                'img-src': "'self'",
                'form-action': false,
            },
            reportUri: 'https://report.test/csp',
            reportTo: 'default',
            reportingEndpoints: { default: 'https://report.test/csp' },
            trustedTypes: 'default allow-duplicates',
        })
        const csp = headers['Content-Security-Policy']
        expect(csp).toContain("img-src 'self'")
        expect(csp).not.toContain('form-action')
        expect(csp).toContain('report-uri https://report.test/csp')
        expect(csp).toContain('report-to default')
        expect(csp).toContain("require-trusted-types-for 'script'")
        expect(csp).toContain('trusted-types default allow-duplicates')
        expect(headers['Reporting-Endpoints']).toBe('default="https://report.test/csp"')
    })

    it('preserves multiple Set-Cookie headers', () => {
        const original = new Response('ok')
        original.headers.append('set-cookie', 'a=1; Path=/')
        original.headers.append('set-cookie', 'b=2; Path=/')

        const secured = applySecurityHeaders(original)
        const cookies = secured.headers.getSetCookie()
        expect(cookies).toHaveLength(2)
        expect(cookies).toContain('a=1; Path=/')
        expect(cookies).toContain('b=2; Path=/')
    })

    it('keeps Set-Cookie when the headers implementation lacks getSetCookie', async () => {
        const original = new Response('ok')
        original.headers.set('set-cookie', 'a=1; Path=/')
        Object.defineProperty(original.headers, 'getSetCookie', {
            value: undefined,
            configurable: true,
        })

        const secured = applySecurityHeaders(original)
        expect(secured.headers.get('set-cookie')).toBe('a=1; Path=/')
        expect(await secured.text()).toBe('ok')
    })

    it('uses the default baseline policy without a nonce', () => {
        const headers = getSecurityHeaders()
        expect(headers).toEqual({
            'Content-Security-Policy-Report-Only': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
            'X-Content-Type-Options': 'nosniff',
            'X-DNS-Prefetch-Control': 'off',
            'X-Download-Options': 'noopen',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Cross-Origin-Resource-Policy': 'same-origin',
        })
        expect(headers['Content-Security-Policy']).toBeUndefined()
        expect(headers['Strict-Transport-Security']).toBeUndefined()
    })

    it('drops injected text after CRLF in reporting and directive options', () => {
        const headers = getSecurityHeaders({
            cspMode: 'enforce',
            reportUri: 'https://report.test/csp\r\nX-Injected: 1',
            reportTo: 'default\r\nX-Injected: 1',
            trustedTypes: 'default\r\nallow-duplicates',
            cspDirectives: {
                'img-src': "'self'\r\nhttps://evil.test",
                '  \r\n  ': 'ignored',
                'script-src\r\nX-Injected': "'unsafe-eval'",
            },
        })
        const csp = headers['Content-Security-Policy']
        const directives = csp.split('; ')
        expect(directives).toContain('report-uri https://report.test/csp')
        expect(directives).toContain('report-to default')
        expect(directives).toContain("require-trusted-types-for 'script'")
        expect(directives).toContain('trusted-types default')
        expect(directives).toContain("img-src 'self'")
        expect(csp).not.toContain('X-Injected')
        expect(csp).not.toContain('allow-duplicates')
        expect(csp).not.toContain('evil.test')
        expect(csp).not.toContain('unsafe-eval')
        expect(csp).not.toContain('\r')
        expect(csp).not.toContain('\n')
    })

    it('prevents semicolon directive injection in reportUri, reportTo, trustedTypes, and cspDirectives', () => {
        const baseline = getSecurityHeaders({ cspMode: 'enforce' })['Content-Security-Policy']
        const baselineCount = baseline.split('; ').length

        const headers = getSecurityHeaders({
            cspMode: 'enforce',
            reportUri: 'https://report.test/csp; script-src *',
            reportTo: 'default; object-src *',
            trustedTypes: "default; frame-ancestors *",
            cspDirectives: {
                'img-src': "'self'; style-src 'unsafe-eval'",
                'media-src; base-uri *': "'none'",
                'upgrade-insecure-requests': '',
            },
        })
        const directives = headers['Content-Security-Policy'].split('; ')
        const directiveNames = directives.map((directive) => directive.split(' ')[0])

        expect(directives).toContain('report-uri https://report.test/csp')
        expect(directives).toContain('report-to default')
        expect(directives).toContain("require-trusted-types-for 'script'")
        expect(directives).toContain('trusted-types default')
        expect(directives).toContain("img-src 'self'")
        expect(directives).toContain('upgrade-insecure-requests')
        expect(directiveNames).not.toContain('media-src')
        expect(directives).not.toContain('script-src *')
        expect(directives).not.toContain('object-src *')
        expect(directives).not.toContain('frame-ancestors *')
        expect(directives).not.toContain("style-src 'unsafe-eval'")
        expect(directives).not.toContain('base-uri *')
        expect(new Set(directiveNames).size).toBe(directiveNames.length)
        // Only the 5 legitimate directives were added on top of the baseline set.
        expect(directives).toHaveLength(baselineCount + 5)

        const leadingSemicolon = getSecurityHeaders({
            cspMode: 'enforce',
            reportUri: '; script-src *',
            reportTo: '; object-src *',
            trustedTypes: '; frame-ancestors *',
        })['Content-Security-Policy'].split('; ')
        const leadingNames = leadingSemicolon.map((directive) => directive.split(' ')[0])
        expect(leadingNames).not.toContain('report-uri')
        expect(leadingNames).not.toContain('report-to')
        expect(leadingNames).not.toContain('trusted-types')
        expect(leadingNames).toContain('require-trusted-types-for')
        expect(leadingSemicolon).toHaveLength(baselineCount + 1)
    })

    it('filters invalid reporting endpoint names and strips unsafe URL characters', () => {
        const headers = getSecurityHeaders({
            reportingEndpoints: {
                default: 'https://report.test/csp"quoted"\r\nnext',
                'bad name': 'https://ignored.test',
                'bad:name': 'https://ignored.test',
                '': 'https://ignored.test',
                empty: '',
                valid_1: 'https://report.test/alt',
            },
        })
        expect(headers['Reporting-Endpoints']).toBe(
            'default="https://report.test/cspquotednext", valid_1="https://report.test/alt"'
        )

        const none = getSecurityHeaders({
            reportingEndpoints: { 'bad name': 'https://ignored.test', empty: '' },
        })
        expect(none['Reporting-Endpoints']).toBeUndefined()
    })

    it('adds only require-trusted-types-for when trustedTypes is true', () => {
        const csp = getSecurityHeaders({ trustedTypes: true })['Content-Security-Policy-Report-Only']
        const directives = csp.split('; ')
        expect(directives).toContain("require-trusted-types-for 'script'")
        expect(directives.some((directive) => directive.startsWith('trusted-types '))).toBe(false)

        const disabled = getSecurityHeaders({ trustedTypes: false })['Content-Security-Policy-Report-Only']
        expect(disabled).not.toContain('require-trusted-types-for')
        expect(disabled).not.toContain('trusted-types')
    })

    it('allows overriding or removing security headers', () => {
        const custom = getSecurityHeaders({
            frameOptions: 'SAMEORIGIN',
            referrerPolicy: 'no-referrer',
            permissionsPolicy: 'camera=()',
            hsts: 'max-age=60',
            crossOriginOpenerPolicy: 'same-origin-allow-popups',
            crossOriginResourcePolicy: 'cross-origin',
        })
        expect(custom['X-Frame-Options']).toBe('SAMEORIGIN')
        expect(custom['Referrer-Policy']).toBe('no-referrer')
        expect(custom['Permissions-Policy']).toBe('camera=()')
        expect(custom['Strict-Transport-Security']).toBe('max-age=60')
        expect(custom['Cross-Origin-Opener-Policy']).toBe('same-origin-allow-popups')
        expect(custom['Cross-Origin-Resource-Policy']).toBe('cross-origin')

        const removed = getSecurityHeaders({
            frameOptions: false,
            referrerPolicy: false,
            permissionsPolicy: false,
            hsts: false,
            crossOriginOpenerPolicy: false,
            crossOriginResourcePolicy: false,
            contentTypeOptions: false,
            dnsPrefetchControl: false,
            downloadOptions: false,
        })
        for (const name of [
            'X-Frame-Options',
            'Referrer-Policy',
            'Permissions-Policy',
            'Strict-Transport-Security',
            'Cross-Origin-Opener-Policy',
            'Cross-Origin-Resource-Policy',
            'X-Content-Type-Options',
            'X-DNS-Prefetch-Control',
            'X-Download-Options',
        ]) {
            expect(removed[name]).toBeUndefined()
        }
        expect(removed['Content-Security-Policy-Report-Only']).toBeTruthy()
    })

    it('derives HSTS from HEDHOP_HTTPS', () => {
        vi.stubEnv('HEDHOP_HTTPS', undefined)
        expect(hstsForEnv()).toBe(false)
        vi.stubEnv('HEDHOP_HTTPS', '0')
        expect(hstsForEnv()).toBe(false)
        vi.stubEnv('HEDHOP_HTTPS', '1')
        expect(hstsForEnv()).toBe('max-age=31536000; includeSubDomains')
    })

    it('emits both explicit CSP and the default report-only header when cspMode is omitted', () => {
        const headers = getSecurityHeaders({ contentSecurityPolicy: "default-src 'none'" })
        expect(headers['Content-Security-Policy']).toBe("default-src 'none'")
        expect(headers['Content-Security-Policy-Report-Only']).toContain("default-src 'self'")
        expect(
            Object.keys(headers).filter((name) => name.toLowerCase().startsWith('content-security-policy'))
        ).toHaveLength(2)
    })
})
