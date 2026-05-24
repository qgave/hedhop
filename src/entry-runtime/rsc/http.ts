import { applySecurityHeaders } from '../../security/headers'
import { sanitizeRedirectTarget as sanitizeSharedRedirectTarget } from '../../shared/utils/redirect-target'
import type { RedirectTarget, SecureResponse, SecurityRuntimeOptions } from './types'

const textErrorHeaders = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
}

export const createSecureResponse = (options: SecurityRuntimeOptions): SecureResponse =>
    (response: Response, nonce?: string): Response =>
        applySecurityHeaders(response, { ...options, nonce })

const textErrorResponse = (
    secure: SecureResponse,
    body: string,
    status: number
): Response => secure(new Response(body, {
    status,
    headers: { ...textErrorHeaders },
}))

export const payloadTooLargeResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Payload Too Large', 413)

export const notAllowedResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Not Found', 404)

export const invalidRedirectResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Invalid redirect target', 400)

export const forbiddenResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Forbidden', 403)

export const actionManifestUnavailableResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Server Action manifest unavailable', 500)

export const actionFailedResponse = (secure: SecureResponse): Response =>
    textErrorResponse(secure, 'Internal Server Error: server action failed', 500)

export { isPayloadTooLargeError } from '../../shared/utils/http-errors'

const SERVER_REDIRECT_LOCATION = {
    href: 'http://hedhop.local/',
    origin: 'http://hedhop.local',
} as const

export const sanitizeRedirectTarget = (target: string): string | null =>
    sanitizeSharedRedirectTarget(target, SERVER_REDIRECT_LOCATION)

export const createRedirectResponse = (
    secure: SecureResponse,
    redirect: RedirectTarget,
    isRscRequest: boolean
): Response => {
    const target = sanitizeRedirectTarget(redirect.path)
    if (!target) return invalidRedirectResponse(secure)

    const headers = new Headers(redirect.headers)
    headers.set('Location', target)

    if (isRscRequest) {
        headers.set('X-Hedhop-Redirect', target)
        return secure(new Response(null, { status: 200, headers }))
    }
    return secure(new Response(null, { status: redirect.status, headers }))
}
