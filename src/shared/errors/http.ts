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
        return new Response(this.message || this.statusText, {
            status: this.statusCode,
            headers: { 'Content-Type': 'text/plain' }
        })
    }
}

export function isHttpError(e: unknown): e is HttpError {
    return e instanceof HttpError
}
