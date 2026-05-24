import { describe, expect, it } from 'vitest'
import {
    actionFailedResponse,
    actionManifestUnavailableResponse,
    createRedirectResponse,
    createSecureResponse,
    forbiddenResponse,
    invalidRedirectResponse,
    isPayloadTooLargeError,
    notAllowedResponse,
    payloadTooLargeResponse,
    sanitizeRedirectTarget,
} from '../../../../src/entry-runtime/rsc/http'

const secure = createSecureResponse({ hsts: false, cspMode: 'report-only' })

describe('secure response wrapper', () => {
    it('applies configured security headers and per-response nonce', () => {
        const response = secure(new Response('ok'), 'nonce-123')
        expect(response.headers.get('content-security-policy-report-only')).toContain("'nonce-nonce-123'")
        expect(response.headers.get('x-frame-options')).toBe('DENY')
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')

        const enforced = createSecureResponse({ hsts: 'max-age=1', cspMode: 'enforce' })(new Response('ok'))
        expect(enforced.headers.get('content-security-policy')).toBeTruthy()
        expect(enforced.headers.get('strict-transport-security')).toBe('max-age=1')
        expect(enforced.headers.get('content-security-policy-report-only')).toBeNull()
    })
})

describe('text response helpers', () => {
    it.each([
        [payloadTooLargeResponse, 413, 'Payload Too Large'],
        [notAllowedResponse, 404, 'Not Found'],
        [invalidRedirectResponse, 400, 'Invalid redirect target'],
        [forbiddenResponse, 403, 'Forbidden'],
        [actionManifestUnavailableResponse, 500, 'Server Action manifest unavailable'],
        [actionFailedResponse, 500, 'Internal Server Error: server action failed'],
    ])('builds the expected plain-text response', async (build, status, body) => {
        const response = build(secure)
        expect(response.status).toBe(status)
        expect(await response.text()).toBe(body)
        expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.get('x-frame-options')).toBe('DENY')
    })
})

describe('payload error detection', () => {
    it('detects payload errors by name, status, message and nested cause', () => {
        expect(isPayloadTooLargeError(new Error('Payload too large'))).toBe(true)
        expect(isPayloadTooLargeError({ name: 'PayloadTooLargeError' })).toBe(true)
        expect(isPayloadTooLargeError({ status: 413 })).toBe(true)
        expect(isPayloadTooLargeError({ statusCode: 413 })).toBe(true)
        expect(isPayloadTooLargeError({ cause: { message: 'request entity too large' } })).toBe(true)
        expect(isPayloadTooLargeError(new Error('nope'))).toBe(false)
        expect(isPayloadTooLargeError('Payload too large')).toBe(false)
        expect(isPayloadTooLargeError({ cause: 'Payload too large' })).toBe(false)
        expect(isPayloadTooLargeError({
            cause: { cause: { cause: { cause: { status: 413 } } } },
        })).toBe(false)
    })

    it('returns false without throwing when error getters throw on first read', () => {
        const hostile = {
            get name(): string {
                throw new Error('name exploded')
            },
            get status(): number {
                throw new Error('status exploded')
            },
            get statusCode(): number {
                throw new Error('statusCode exploded')
            },
            get message(): string {
                throw new Error('message exploded')
            },
            get cause(): unknown {
                throw new Error('cause exploded')
            },
        }
        expect(() => isPayloadTooLargeError(hostile)).not.toThrow()
        expect(isPayloadTooLargeError(hostile)).toBe(false)

        const partialHostile = {
            get name(): string {
                throw new Error('name exploded')
            },
            status: 413,
        }
        expect(isPayloadTooLargeError(partialHostile)).toBe(true)
    })
})

describe('redirect target hardening', () => {
    it('accepts local targets and rejects unsafe or non-canonical ones', () => {
        expect(sanitizeRedirectTarget('/login')).toBe('/login')
        expect(sanitizeRedirectTarget('/a?b=1#c')).toBe('/a?b=1#c')
        expect(sanitizeRedirectTarget('relative/path')).toBe('relative/path')
        expect(sanitizeRedirectTarget('//evil.test')).toBeNull()
        expect(sanitizeRedirectTarget('/\\evil.test')).toBeNull()
        expect(sanitizeRedirectTarget('https://evil.test')).toBeNull()
        expect(sanitizeRedirectTarget('javascript:alert(1)')).toBeNull()
        expect(sanitizeRedirectTarget(' /trimmed')).toBeNull()
        expect(sanitizeRedirectTarget('/ok\r\nX-Injected: 1')).toBeNull()
        expect(sanitizeRedirectTarget('')).toBeNull()
    })

    it('creates HTML redirects and RSC redirect headers safely', () => {
        const html = createRedirectResponse(secure, { path: '/next', status: 303, headers: { 'X-Custom': '1' } }, false)
        expect(html.status).toBe(303)
        expect(html.headers.get('location')).toBe('/next')
        expect(html.headers.get('x-custom')).toBe('1')
        expect(html.headers.get('x-frame-options')).toBe('DENY')

        const rsc = createRedirectResponse(secure, { path: '/next', status: 303 }, true)
        expect(rsc.status).toBe(200)
        expect(rsc.headers.get('location')).toBe('/next')
        expect(rsc.headers.get('x-hedhop-redirect')).toBe('/next')
        expect(rsc.body).toBeNull()
    })

    it('returns a controlled 400 on unsafe redirect targets', async () => {
        const response = createRedirectResponse(secure, { path: '//evil.test', status: 302 }, false)
        expect(response.status).toBe(400)
        expect(response.headers.get('location')).toBeNull()
        expect(await response.text()).toBe('Invalid redirect target')
    })
})
