import { describe, expect, it } from 'vitest'
import { HttpError, isHttpError } from '../../../src/shared/errors/http'
import { isPayloadTooLargeError } from '../../../src/shared/utils/http-errors'

describe('HttpError', () => {
    it('sets the error name and defaults to a 500 Internal Server Error', () => {
        const error = new HttpError('Boom')
        expect(error).toBeInstanceOf(Error)
        expect(error).toBeInstanceOf(HttpError)
        expect(error.name).toBe('HttpError')
        expect(error.message).toBe('Boom')
        expect(error.statusCode).toBe(500)
        expect(error.statusText).toBe('Internal Server Error')
    })

    it('accepts custom status codes and status text', () => {
        const error = new HttpError('Not found', 404, 'Not Found')
        expect(error.message).toBe('Not found')
        expect(error.statusCode).toBe(404)
        expect(error.statusText).toBe('Not Found')
    })

    it('builds a plain-text response with status text', async () => {
        const response = new HttpError('Not found', 404, 'Not Found').toResponse()
        expect(response.status).toBe(404)
        expect(response.statusText).toBe('Not Found')
        expect(response.headers.get('content-type')).toBe('text/plain')
        expect(await response.text()).toBe('Not found')
    })

    it('falls back to statusText when the message is empty', async () => {
        const response = new HttpError('', 404, 'Not Found').toResponse()
        expect(response.status).toBe(404)
        expect(response.statusText).toBe('Not Found')
        expect(response.headers.get('content-type')).toBe('text/plain')
        expect(await response.text()).toBe('Not Found')
    })

    it.each([204, 205, 304])('returns a bodyless response for status %i', async (statusCode) => {
        const response = new HttpError('No body allowed', statusCode, 'No Content').toResponse()
        expect(response.status).toBe(statusCode)
        expect(response.statusText).toBe('No Content')
        expect(response.body).toBeNull()
        expect(await response.text()).toBe('')
    })

    it('coerces non-string status text instead of throwing', async () => {
        const response = new HttpError('Bad status', 400, 123 as unknown as string).toResponse()
        expect(response.status).toBe(400)
        expect(response.statusText).toBe('123')
        expect(await response.text()).toBe('Bad status')
    })

    it.each([199, 600, Number.NaN, 500.5])('normalizes invalid status %s to 500', async (statusCode) => {
        const response = new HttpError('Bad status', statusCode, 'Bad Status').toResponse()
        expect(response.status).toBe(500)
        expect(response.statusText).toBe('Bad Status')
        expect(await response.text()).toBe('Bad status')
    })
})

describe('isHttpError', () => {
    it('recognises HttpError instances and subclasses', () => {
        class CustomHttpError extends HttpError {}
        expect(isHttpError(new HttpError('missing', 404, 'Not Found'))).toBe(true)
        expect(isHttpError(new CustomHttpError('missing', 404, 'Not Found'))).toBe(true)
    })

    it('rejects other values', () => {
        expect(isHttpError(new Error('boom'))).toBe(false)
        expect(isHttpError(null)).toBe(false)
        expect(isHttpError(undefined)).toBe(false)
        expect(isHttpError({ message: 'missing', statusCode: 404, statusText: 'Not Found' })).toBe(false)
        expect(isHttpError('HttpError')).toBe(false)
    })
})

describe('isPayloadTooLargeError', () => {
    it('detects direct name, status, statusCode, and message matches', () => {
        expect(isPayloadTooLargeError({ name: 'PayloadTooLargeError' })).toBe(true)
        expect(isPayloadTooLargeError({ status: 413 })).toBe(true)
        expect(isPayloadTooLargeError({ statusCode: 413 })).toBe(true)
        expect(isPayloadTooLargeError(new Error('Payload too large'))).toBe(true)
        expect(isPayloadTooLargeError(new Error('Body exceeded 1mb limit'))).toBe(true)
        expect(isPayloadTooLargeError(new Error('Request entity too large'))).toBe(true)
    })

    it('finds payload errors at cause depths 2 and 3 and stops at depth 4', () => {
        const direct = { statusCode: 413 }
        expect(isPayloadTooLargeError({ cause: { cause: direct } })).toBe(true)
        expect(isPayloadTooLargeError({
            cause: { cause: { cause: { name: 'PayloadTooLargeError' } } },
        })).toBe(true)
        expect(isPayloadTooLargeError({
            cause: { cause: { cause: { cause: direct } } },
        })).toBe(false)
    })

    it('handles cyclic cause chains and primitives without hanging', () => {
        const self: Record<string, unknown> = {}
        self.cause = self
        expect(isPayloadTooLargeError(self)).toBe(false)

        const first: Record<string, unknown> = {}
        const second: Record<string, unknown> = { cause: first }
        first.cause = second
        expect(isPayloadTooLargeError(first)).toBe(false)

        expect(isPayloadTooLargeError(new Error('boom'))).toBe(false)
        expect(isPayloadTooLargeError('payload too large')).toBe(false)
        expect(isPayloadTooLargeError(413)).toBe(false)
        expect(isPayloadTooLargeError(null)).toBe(false)
        expect(isPayloadTooLargeError(undefined)).toBe(false)
        expect(isPayloadTooLargeError(true)).toBe(false)
        expect(isPayloadTooLargeError(new Error('ok', { cause: 'body exceeded' }))).toBe(false)
    })
})
