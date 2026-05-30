import { logServerError } from '../../monitoring/server'
import { escapeHtml } from '../../security/sanitize'
import {
    isHttpError,
    normalizeErrorStatus,
    sanitizeStatusText,
} from '../../shared/errors/http'
import { isPayloadTooLargeError, payloadTooLargeResponse } from './http'
import type { SecureResponse } from './types'

export type ErrorResponseOptions = {
    secure: SecureResponse
    dev: boolean
}

export const createErrorResponse = (
    error: unknown,
    request: Request,
    durationMs: number,
    options: ErrorResponseOptions
): Response => {
    const { secure, dev } = options
    if (isPayloadTooLargeError(error)) return payloadTooLargeResponse(secure)
    if (isHttpError(error)) {
        const status = normalizeErrorStatus(error.statusCode)
        const statusText = typeof error.statusText === 'string' && error.statusText
            ? sanitizeStatusText(error.statusText) || 'Internal Server Error'
            : 'Internal Server Error'
        if (status >= 500) {
            logServerError(error, request, { dev, status: 500, durationMs })
        }
        const title = `${status} - ${statusText}`
        const message = dev && error.message ? escapeHtml(error.message) : escapeHtml(statusText)
        return secure(new Response(
            `<!DOCTYPE html><html><body><h1>${escapeHtml(title)}</h1><p>${message}</p></body></html>`,
            { status, headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' } }
        ))
    }

    logServerError(error, request, { dev, status: 500, durationMs })

    const message = dev && error instanceof Error ? escapeHtml(error.message) : 'Internal Server Error'

    return secure(new Response(
        `<!DOCTYPE html><html><body><h1>500 - Server Error</h1><p>${message}</p></body></html>`,
        {
            status: 500,
            headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }
        }
    ))
}
