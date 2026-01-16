const NO_BODY_STATUSES = new Set([204, 205, 304])

const isValidResponseStatus = (status: number): boolean =>
    Number.isInteger(status) && status >= 200 && status <= 599

const isBodylessStatus = (status: number): boolean => NO_BODY_STATUSES.has(status)

export const normalizeErrorStatus = (statusCode: unknown): number => {
    if (typeof statusCode !== 'number' || !isValidResponseStatus(statusCode)) return 500
    if (isBodylessStatus(statusCode)) return 500
    return statusCode
}

export const sanitizeStatusText = (statusText: unknown): string =>
    String(statusText ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()

export class HttpError extends Error {
    constructor(
        message: string,
        readonly statusCode = 500,
        readonly statusText = 'Internal Server Error'
    ) {
        super(message)
        this.name = 'HttpError'
        if (Error.captureStackTrace) Error.captureStackTrace(this, HttpError)
    }

    toResponse(): Response {
        const status = isValidResponseStatus(this.statusCode) ? this.statusCode : 500
        const statusText = sanitizeStatusText(this.statusText)
        const body = isBodylessStatus(status)
            ? null
            : (this.message || statusText)
        return new Response(body, {
            status,
            statusText,
            headers: { 'Content-Type': 'text/plain' }
        })
    }
}

export const isHttpError = (e: unknown): e is HttpError => e instanceof HttpError
