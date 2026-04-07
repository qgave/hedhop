import type { RedirectLocation } from '../shared/utils/redirect-target'
import { resolveUrl, sanitizeRedirectTarget, toLocationHref } from './url'

const REQUEST_TIMEOUT_MS = 10_000
const MAX_REDIRECT_HOPS = 5

interface RscFetchErrorMessages {
    status: (status: number, href: string) => string
    unsafeRedirect: (target: string) => string
    tooManyRedirects: (href: string) => string
    emptyBody: string
    contentType: (contentType: string) => string
}

export interface FetchRscWithRedirectsOptions<TPayload> {
    href: string
    location: RedirectLocation
    signal?: AbortSignal
    fetch?: typeof fetch
    redirected?: boolean
    applyMetadata: (response: Response) => void
    decodePayload: (body: ReadableStream<Uint8Array>) => Promise<TPayload>
    errorMessages?: Partial<RscFetchErrorMessages>
}

export interface FetchRscWithRedirectsResult<TPayload> {
    payload: TPayload
    redirected: boolean
    finalHref: string
}

const DEFAULT_ERROR_MESSAGES: RscFetchErrorMessages = {
    status: (status) => `Failed to fetch RSC: ${status}`,
    unsafeRedirect: (target) => `Unsafe RSC redirect target: ${target}`,
    tooManyRedirects: () => 'Too many RSC redirects',
    emptyBody: 'Empty response body',
    contentType: (contentType) => `Invalid RSC response content type: ${contentType || '(missing)'}`,
}

const cancelResponseBody = async (response: Response): Promise<void> => {
    if (!response.body) return
    try {
        await response.body.cancel()
    } catch {
        // The body may already be locked or consumed; nothing left to release.
    }
}

const throwStatusError = async (
    response: Response,
    errors: RscFetchErrorMessages,
    href: string
): Promise<never> => {
    await cancelResponseBody(response)
    throw new Error(errors.status(response.status, href))
}

const assertValidRscResponse = async (
    response: Response,
    errors: RscFetchErrorMessages,
    href: string
): Promise<void> => {
    if (response.status >= 500) await throwStatusError(response, errors, href)
    if (!(response.status === 404 || (response.status >= 200 && response.status < 300))) {
        await throwStatusError(response, errors, href)
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('text/x-component')) {
        await cancelResponseBody(response)
        throw new Error(errors.contentType(contentType))
    }
}

type RscRedirectOptions = {
    href: string
    location: FetchRscWithRedirectsOptions<unknown>['location']
}

const followRscRedirect = async (
    response: Response,
    options: RscRedirectOptions,
    errors: RscFetchErrorMessages,
    currentUrl: URL,
    hops: number
): Promise<{ nextUrl: URL; hops: number } | null> => {
    const redirectHeader = response.headers.get('X-Hedhop-Redirect')
    if (!redirectHeader) return null
    const target = sanitizeRedirectTarget(redirectHeader, options.location)
    if (!target) throw new Error(errors.unsafeRedirect(redirectHeader))
    if (hops >= MAX_REDIRECT_HOPS) throw new Error(errors.tooManyRedirects(options.href))
    await cancelResponseBody(response)
    return {
        nextUrl: resolveUrl(target, currentUrl),
        hops: hops + 1,
    }
}

export const fetchRscWithRedirects = async <TPayload>(
    options: FetchRscWithRedirectsOptions<TPayload>
): Promise<FetchRscWithRedirectsResult<TPayload>> => {
    const errors: RscFetchErrorMessages = { ...DEFAULT_ERROR_MESSAGES, ...options.errorMessages }
    const fetchImpl = options.fetch ?? fetch
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const signal = options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal
    let currentUrl = resolveUrl(options.href, options.location)
    let wasRedirected = options.redirected ?? false
    let hops = 0

    for (;;) {
        const rscUrl = `${currentUrl.pathname}.rsc${currentUrl.search}`
        const response = await fetchImpl(rscUrl, { signal })

        if (response.status < 500) {
            const redirect = await followRscRedirect(response, options, errors, currentUrl, hops)
            if (redirect) {
                hops = redirect.hops
                wasRedirected = true
                currentUrl = redirect.nextUrl
                continue
            }
        }
        await assertValidRscResponse(response, errors, options.href)

        options.applyMetadata(response)
        if (!response.body) throw new Error(errors.emptyBody)
        const payload = await options.decodePayload(response.body)
        return {
            payload,
            redirected: wasRedirected,
            finalHref: toLocationHref(currentUrl),
        }
    }
}
