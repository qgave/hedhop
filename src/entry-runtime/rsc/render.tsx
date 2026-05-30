import { runWithNonce } from '../../security/nonce'
import type { ServerTimingMetric } from '../../monitoring/server'
import type { RouteResult } from '../../types'
import { createRedirectResponse } from './http'
import { setMetadataHeader, setParamsHeader } from './request'
import { timingNow } from './timing'
import type {
    ActionOutcome,
    RenderToReadableStream,
    SecureResponse,
    SSREntry,
    UserAppModule,
} from './types'

export type RenderMatchedOptions = {
    request: Request
    result: RouteResult
    isRscRequest: boolean
    nonce?: string
    action: ActionOutcome
    timings: ServerTimingMetric[]
    secure: SecureResponse
    renderToReadableStream: RenderToReadableStream
    loadSsrModule: () => Promise<SSREntry>
    getUserApp: () => Promise<UserAppModule>
    streaming: boolean
    ssrTimeout: number
}

const cancelStream = async (stream: ReadableStream): Promise<void> => {
    try {
        await stream.cancel()
    } catch {
        // The stream may already be locked or consumed; nothing left to release.
    }
}

export const renderMatchedResult = async ({
    request,
    result,
    isRscRequest,
    nonce,
    action,
    timings,
    secure,
    renderToReadableStream,
    loadSsrModule,
    getUserApp,
    streaming,
    ssrTimeout,
}: RenderMatchedOptions): Promise<Response> => {
    if (result.redirect) return createRedirectResponse(secure, result.redirect, isRscRequest)

    const rscStartedAt = timingNow()
    const { default: Skeleton } = await getUserApp()
    const fullDocument = <Skeleton />
    const timeoutMs = ssrTimeout
    const renderSignal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)])
    const renderOptions = {
        ...(action.temporaryReferences ? { temporaryReferences: action.temporaryReferences } : {}),
        signal: renderSignal,
    }
    const rscStream = runWithNonce(nonce, () => renderToReadableStream(
        {
            root: fullDocument,
            returnValue: action.returnValue,
            formState: action.formState,
            params: result.params,
        },
        renderOptions
    ))
    timings.push({ name: 'rsc', description: 'RSC render', duration: timingNow() - rscStartedAt })

    if (isRscRequest) {
        const headers = new Headers(result.headers)
        headers.set('Content-Type', 'text/x-component;charset=utf-8')
        setMetadataHeader(headers, result.config.meta ?? result.config.metadata)
        setParamsHeader(headers, result.params)
        return secure(new Response(rscStream, {
            status: action.actionStatus ?? result.status ?? 200,
            headers,
        }), nonce)
    }

    const ssrStartedAt = timingNow()
    let ssrEntry: SSREntry
    try {
        ssrEntry = await loadSsrModule()
    } catch (error) {
        await cancelStream(rscStream)
        throw error
    }
    let shellFailed = false
    let htmlStream: ReadableStream
    const metadata = result.config.meta ?? result.config.metadata
    try {
        htmlStream = await ssrEntry.handleSsr(rscStream, metadata, {
            enableStreaming: streaming,
            timeoutMs: ssrTimeout,
            formState: action.formState,
            nonce,
            signal: request.signal,
            onShellError: () => { shellFailed = true },
        })
    } catch (error) {
        await cancelStream(rscStream)
        throw error
    }
    timings.push({ name: 'ssr', description: 'SSR shell', duration: timingNow() - ssrStartedAt })
    const headers = new Headers(result.headers)
    headers.set('Content-Type', 'text/html')
    return secure(new Response(htmlStream, { status: shellFailed ? 500 : result.status ?? 200, headers }), nonce)
}
