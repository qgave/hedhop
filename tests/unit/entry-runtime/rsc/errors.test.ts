import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSecureResponse } from '../../../../src/entry-runtime/rsc/http'
import { createErrorResponse } from '../../../../src/entry-runtime/rsc/errors'
import { HttpError } from '../../../../src/shared/errors/http'

const secure = createSecureResponse({ hsts: false, cspMode: 'report-only' })
const request = new Request('https://app.test/notes?token=secret', {
    method: 'POST',
    headers: { cookie: 'session=secret' },
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('createErrorResponse', () => {
    it('renders HttpError pages with dev details and logs 5xx redacted', async () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const error = new HttpError('<script>db down</script>', 503, 'Service Unavailable')
        const response = createErrorResponse(error, request, 12.345, { secure, dev: true })
        const html = await response.text()

        expect(response.status).toBe(503)
        expect(response.headers.get('content-type')).toBe('text/html')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.get('x-frame-options')).toBe('DENY')
        expect(html).toContain('<h1>503 - Service Unavailable</h1>')
        expect(html).toContain('&lt;script&gt;db down&lt;/script&gt;')
        expect(spy).toHaveBeenCalledTimes(1)
        const line = spy.mock.calls[0][0] as string
        expect(line).toContain('[Hedhop] Unhandled server error:')
        expect(line).toContain('"path":"/notes"')
        expect(line).not.toContain('token=secret')
        expect(line).not.toContain('session=secret')
    })

    it('hides error messages in production and logs without stack', async () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const error = new HttpError('secret detail', 500, 'Internal Server Error')
        const response = createErrorResponse(error, request, 2, { secure, dev: false })
        const html = await response.text()

        expect(html).not.toContain('secret detail')
        expect(html).toContain('Internal Server Error')
        const line = spy.mock.calls[0][0] as string
        expect(line).not.toContain('"stack"')
    })

    it('logs 4xx HttpError without server error noise', async () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const response = createErrorResponse(new HttpError('Missing', 404, 'Not Found'), request, 2, { secure, dev: false })
        expect(response.status).toBe(404)
        expect(await response.text()).toContain('<h1>404 - Not Found</h1>')
        expect(spy).not.toHaveBeenCalled()
    })

    it('renders generic 500 pages and escapes dev error messages', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const dev = createErrorResponse(new Error('<boom>'), request, 1, { secure, dev: true })
        expect(await dev.text()).toContain('&lt;boom&gt;')

        const prod = createErrorResponse(new Error('secret'), request, 1, { secure, dev: false })
        expect(prod.status).toBe(500)
        expect(await prod.text()).toContain('Internal Server Error')
    })

    it.each([0, 99, 199, 600, 999, 500.5, Number.NaN, Number.POSITIVE_INFINITY, 204, 205, 304])(
        'falls back to 500 for the invalid HttpError statusCode %s without throwing',
        async (statusCode) => {
            const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
            let response: Response | undefined
            expect(() => {
                response = createErrorResponse(
                    new HttpError('bad status', statusCode, 'Bad Status'),
                    request,
                    1,
                    { secure, dev: false }
                )
            }).not.toThrow()
            expect(response?.status).toBe(500)
            expect(await response?.text()).toContain('<h1>500 - Bad Status</h1>')
            expect(spy).toHaveBeenCalledTimes(1)
        }
    )

    it('returns 413 without logging for payload errors and suppresses abort noise in production', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
        const tooLarge = createErrorResponse(new Error('Payload too large'), request, 1, { secure, dev: false })
        expect(tooLarge.status).toBe(413)
        expect(spy).not.toHaveBeenCalled()

        const abort = new DOMException('aborted', 'AbortError')
        const response = createErrorResponse(abort, request, 1, { secure, dev: false })
        expect(response.status).toBe(500)
        expect(spy).not.toHaveBeenCalled()
    })
})
