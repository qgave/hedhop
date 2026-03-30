import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    applyServerTiming,
    createServerErrorRecord,
    formatServerTiming,
    isAbortLikeError,
    logServerError,
    sanitizeRequestPath,
    sanitizeTimingDescription,
    sanitizeTimingName,
} from '../../../src/monitoring/server'

afterEach(() => {
    vi.restoreAllMocks()
})

describe('server timing helpers', () => {
    it('sanitizes metric names, descriptions and durations', () => {
        expect(sanitizeTimingName('route_match-1')).toBe('route_match-1')
        expect(sanitizeTimingName('bad name')).toBeNull()
        expect(sanitizeTimingDescription('Route "match"\n')).toBe('Route match')
        expect(formatServerTiming([
            { name: 'route', description: 'Route "match"\n', duration: 1.26 },
            { name: 'bad name', duration: 3 },
            { name: 'rsc', duration: Number.NaN },
            { name: 'ssr', description: 'SSR shell', duration: -5 },
            { name: 'zero', duration: Number.POSITIVE_INFINITY },
        ])).toBe('route;desc="Route match";dur=1.3, rsc;dur=0.0, ssr;desc="SSR shell";dur=0.0, zero;dur=0.0')
    })

    it('attaches Server-Timing only when the response does not define it', () => {
        const response = applyServerTiming(new Response('ok'), [
            { name: 'route', description: 'Route match', duration: 1.2 },
        ])
        expect(response.headers.get('server-timing')).toBe('route;desc="Route match";dur=1.2')

        const custom = new Response('ok', { headers: { 'Server-Timing': 'user;dur=42' } })
        const preserved = applyServerTiming(custom, [{ name: 'route', duration: 1.2 }])
        expect(preserved).toBe(custom)
        expect(preserved.headers.get('server-timing')).toBe('user;dur=42')

        const redirect = applyServerTiming(Response.redirect('https://app.test/next', 302), [
            { name: 'route', duration: 2 },
        ])
        expect(redirect.status).toBe(302)
        expect(redirect.headers.get('location')).toBe('https://app.test/next')
        expect(redirect.headers.get('server-timing')).toBe('route;dur=2.0')
    })

    it('sanitizes request paths without query strings or control characters', () => {
        expect(sanitizeRequestPath(new Request('https://app.test/notes/42?token=secret#frag'))).toBe('/notes/42')
        expect(sanitizeRequestPath(new URL('https://app.test/a/b?x=1'))).toBe('/a/b')
        expect(sanitizeRequestPath('/' + 'a'.repeat(400))).toHaveLength(256)
    })

    it('handles invalid timing names, descriptions, and empty metrics', () => {
        expect(sanitizeTimingName('  route-1_2  ')).toBe('route-1_2')
        expect(sanitizeTimingName('1route')).toBeNull()
        expect(sanitizeTimingName('-route')).toBeNull()
        expect(sanitizeTimingName('')).toBeNull()
        expect(sanitizeTimingName(42)).toBeNull()
        expect(sanitizeTimingName(null)).toBeNull()

        expect(sanitizeTimingDescription('Route "match"\n\u0000\u007f')).toBe('Route match')
        expect(sanitizeTimingDescription('x'.repeat(100))).toHaveLength(64)
        expect(sanitizeTimingDescription(123)).toBe('')

        expect(formatServerTiming([])).toBe('')
        expect(formatServerTiming([{ name: 'bad name', duration: 1 }])).toBe('')

        const untouched = new Response('ok')
        expect(applyServerTiming(untouched, [])).toBe(untouched)
        expect(untouched.headers.get('server-timing')).toBeNull()

        const invalidOnly = applyServerTiming(untouched, [{ name: 'bad name', duration: 1 }])
        expect(invalidOnly).toBe(untouched)
        expect(invalidOnly.headers.get('server-timing')).toBeNull()
    })

    it('sanitizes malformed request paths without throwing', () => {
        expect(sanitizeRequestPath('http://[::1/notes?token=secret')).toBe('http://[::1/notes')
        expect(sanitizeRequestPath('http://[::1/a\u0000b?token=1')).toBe('http://[::1/ab')
        expect(sanitizeRequestPath('')).toBe('/')
        expect(sanitizeRequestPath('?q=1')).toBe('/')
    })
})

describe('server error logging', () => {
    it('logs structured 5xx errors without request bodies, cookies or query strings', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const request = new Request('https://app.test/notes?token=secret', {
            method: 'POST',
            headers: { cookie: 'session=very-secret' },
            body: 'body-secret',
        })

        const record = logServerError(new Error('boom'), request, { status: 500, durationMs: 12.345 })
        expect(record).toMatchObject({
            level: 'error',
            event: 'server.request.error',
            method: 'POST',
            path: '/notes',
            status: 500,
            durationMs: 12.3,
            error: { name: 'Error', message: 'boom' },
        })
        expect(record?.error.stack).toBeUndefined()

        expect(spy).toHaveBeenCalledTimes(1)
        const line = spy.mock.calls[0][0] as string
        expect(line).toContain('[Hedhop] Unhandled server error:')
        expect(line).toContain('"path":"/notes"')
        expect(line).not.toContain('token=secret')
        expect(line).not.toContain('session=very-secret')
        expect(line).not.toContain('body-secret')
    })

    it('includes stack traces in development and suppresses abort noise in production', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const request = new Request('https://app.test/notes')
        const error = new Error('boom')

        const dev = logServerError(error, request, { dev: true })
        expect(dev?.error.stack).toBeTypeOf('string')
        expect(spy).toHaveBeenCalledTimes(1)

        spy.mockClear()
        const abort = new DOMException('The operation was aborted', 'AbortError')
        expect(isAbortLikeError(abort)).toBe(true)
        expect(isAbortLikeError(new Error('boom'))).toBe(false)
        expect(logServerError(abort, request, { dev: false })).toBeNull()
        expect(spy).not.toHaveBeenCalled()
    })

    it('builds structured server error records', () => {
        const request = new Request('https://app.test/dashboard', { method: 'GET' })
        const built = createServerErrorRecord(new Error('boom'), request, { status: 503, durationMs: 3 })
        expect(built.status).toBe(503)
        expect(built.method).toBe('GET')
        expect(built.path).toBe('/dashboard')
    })

    it('serializes non-Error values defensively', () => {
        const request = new Request('https://app.test/errors')
        expect(createServerErrorRecord('plain failure', request).error).toEqual({
            name: 'Error',
            message: 'plain failure',
        })
        expect(createServerErrorRecord({ code: 'E_FAIL', detail: 1 }, request).error).toEqual({
            name: 'Error',
            message: '{"code":"E_FAIL","detail":1}',
        })
        expect(createServerErrorRecord(null, request).error).toEqual({
            name: 'Error',
            message: 'null',
        })
        expect(createServerErrorRecord(undefined, request).error).toEqual({
            name: 'Error',
            message: 'Unknown error',
        })

        const circular: Record<string, unknown> = {}
        circular.self = circular
        expect(createServerErrorRecord(circular, request).error).toEqual({
            name: 'Error',
            message: 'Unknown error',
        })
        expect(createServerErrorRecord(1n, request).error).toEqual({
            name: 'Error',
            message: 'Unknown error',
        })
    })

    it('defaults empty error names and keeps empty messages', () => {
        const error = new Error('')
        error.name = ''
        const request = new Request('https://app.test/errors')
        expect(createServerErrorRecord(error, request).error).toMatchObject({
            name: 'Error',
            message: '',
        })
    })

    it('truncates RSC digests to 128 characters and ignores invalid digests', () => {
        const request = new Request('https://app.test/rsc')
        const error = Object.assign(new Error('rsc'), { digest: 'd'.repeat(200) })
        expect(createServerErrorRecord(error, request).error.digest).toBe('d'.repeat(128))

        const invalid = Object.assign(new Error('rsc'), { digest: 123 })
        expect(createServerErrorRecord(invalid, request).error.digest).toBeUndefined()
        const empty = Object.assign(new Error('rsc'), { digest: '' })
        expect(createServerErrorRecord(empty, request).error.digest).toBeUndefined()
    })

    it('strips control characters and truncates messages and stack traces', () => {
        const request = new Request('https://app.test/errors')
        const error = new Error(`a\u0000b\u001fc${'m'.repeat(600)}`)
        const prod = createServerErrorRecord(error, request, { dev: false })
        expect(prod.error.message.startsWith('abc')).toBe(true)
        expect(prod.error.message).toHaveLength(500)
        expect(prod.error.message).not.toContain('\u0000')
        expect(prod.error.stack).toBeUndefined()

        const devError = new Error('boom')
        devError.stack = `${'s\u0000'.repeat(2100)}\nstack`
        const dev = createServerErrorRecord(devError, request, { dev: true })
        expect(dev.error.stack).toHaveLength(2000)
        expect(dev.error.stack).not.toContain('\u0000')
        expect(dev.error.stack).not.toContain('\n')
    })

    it('normalizes invalid statuses to 500', () => {
        const request = new Request('https://app.test/errors')
        for (const status of [Number.NaN, 500.5, Number.POSITIVE_INFINITY, '500']) {
            expect(
                createServerErrorRecord(new Error('boom'), request, { status: status as number }).status
            ).toBe(500)
        }
        expect(createServerErrorRecord(new Error('boom'), request, { status: 503 }).status).toBe(503)
    })

    it('returns null for statuses below 500 without logging', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const request = new Request('https://app.test/missing')
        expect(logServerError(new Error('missing'), request, { status: 404 })).toBeNull()
        expect(logServerError(new Error('missing'), request, { status: 499 })).toBeNull()
        expect(spy).not.toHaveBeenCalled()
    })

    it('suppresses abort-like errors only in production for all recognized shapes', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const request = new Request('https://app.test/stream')
        const errors: unknown[] = [
            new DOMException('aborted', 'AbortError'),
            new DOMException('timed out', 'TimeoutError'),
            Object.assign(new Error('aborted'), { code: 'ABORT_ERR' }),
            Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }),
            { name: 'AbortError' },
            { code: 'ETIMEDOUT' },
        ]
        for (const error of errors) {
            expect(isAbortLikeError(error)).toBe(true)
            expect(logServerError(error, request, { dev: false })).toBeNull()
        }
        expect(spy).not.toHaveBeenCalled()

        for (const error of errors) {
            expect(logServerError(error, request, { dev: true })).not.toBeNull()
        }
        expect(spy).toHaveBeenCalledTimes(errors.length)
        expect(isAbortLikeError(null)).toBe(false)
        expect(isAbortLikeError('AbortError')).toBe(false)
        expect(isAbortLikeError({ name: 'OtherError', code: 'OTHER' })).toBe(false)
    })
})
