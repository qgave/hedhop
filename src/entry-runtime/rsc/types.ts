import type { ComponentType, ReactNode } from 'react'
import type { ReactFormState } from 'react-dom/client'
import type { PageMetadata, PageModule, RouteResult } from '../../types'
import type { Router } from '../../router/define'
import type { TrailingSlashOption } from '../../router/path'
import type { SecurityHeadersOptions } from '../../security/headers'

export type UserAppModule = {
    default: ComponentType
    router: Router
}

export type ModuleLoaderMap = Record<string, () => Promise<PageModule>>

export type ActionManifest = {
    pages: Record<string, string[]>
    layouts: Record<string, string[]>
} | null

export type SecurityRuntimeOptions = Pick<SecurityHeadersOptions, 'hsts' | 'cspMode'>

export type SecureResponse = (response: Response, nonce?: string) => Response

export interface SSREntry {
    handleSsr(
        rscStream: ReadableStream,
        meta?: PageMetadata,
        opts?: {
            enableStreaming?: boolean
            timeoutMs?: number
            formState?: ReactFormState
            nonce?: string
            signal?: AbortSignal
            onShellError?: (error: unknown) => void
        }
    ): Promise<ReadableStream>
}

export type ActionReturnValue = { ok: boolean; data: unknown }

export interface ActionOutcome {
    response?: Response
    returnValue?: ActionReturnValue
    actionStatus?: number
    temporaryReferences?: unknown
    formState?: ReactFormState
}

export type ServerReferenceMetadata = { id: string; name: string }

export type ServerActionDecodeOptions = {
    onServerReference: (metadata: ServerReferenceMetadata) => void
}

export type ServerActionRuntime = {
    createTemporaryReferenceSet: () => unknown
    decodeReply: (
        body: string | FormData,
        options: { temporaryReferences?: unknown },
        extraOptions: ServerActionDecodeOptions
    ) => Promise<unknown[]>
    loadServerAction: (id: string) => Promise<Function>
    decodeAction: (
        form: FormData,
        extraOptions: ServerActionDecodeOptions
    ) => Promise<() => Promise<unknown>>
    decodeFormState: (actionResult: unknown, form: FormData) => Promise<ReactFormState | undefined>
}

export type RscRenderData = {
    root: ReactNode
    returnValue?: ActionReturnValue
    formState?: ReactFormState
    params?: Record<string, string | undefined>
}

export type RscRenderOptions = {
    temporaryReferences?: unknown
    signal: AbortSignal
}

export type RenderToReadableStream = (
    data: RscRenderData,
    options: RscRenderOptions
) => ReadableStream

export interface RequestRouteInfo {
    url: URL
    pathname: string
    isRscRequest: boolean
    actionId: string | undefined
}

export type RequestPathOptions = {
    base: string
    trailingSlash: TrailingSlashOption
}

export type RedirectTarget = NonNullable<RouteResult['redirect']>
