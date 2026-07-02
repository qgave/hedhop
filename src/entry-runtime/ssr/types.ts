import type { ReactNode } from 'react'
import type { ReactFormState } from 'react-dom/client'

export interface SsrHtmlStream extends ReadableStream<Uint8Array> {
    allReady: Promise<void>
}

export type RenderToReadableStream = (
    node: ReactNode,
    options: {
        nonce?: string
        signal?: AbortSignal
        formState?: ReactFormState
        onError?: (error: unknown) => void
    }
) => Promise<SsrHtmlStream>

export type CreateFromReadableStream = <T>(stream: ReadableStream) => Promise<T>

export interface SsrRuntimeDeps {
    dev: boolean
    getClientEntryUrl: () => string
    createFromReadableStream: CreateFromReadableStream
    renderToReadableStream: RenderToReadableStream
}
