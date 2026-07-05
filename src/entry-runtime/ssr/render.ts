import type { ReactNode } from 'react'
import type { ReactFormState } from 'react-dom/client'
import { createHtmlDocumentTransform } from '../../rendering/html-normalize'
import { runWithNonce } from '../../security/nonce'
import { cancelStream, raceWithSignal } from './stream'
import type { CreateFromReadableStream, RenderToReadableStream } from './types'

type RscPayload = { root: ReactNode }

export interface RenderRootDeps {
    dev: boolean
    renderToReadableStream: RenderToReadableStream
}

export interface RenderDeps extends RenderRootDeps {
    createFromReadableStream: CreateFromReadableStream
}

/** @internal */
export const renderRoot = async (
    root: ReactNode,
    nonce: string | undefined,
    streaming: boolean,
    signal: AbortSignal | undefined,
    formState: ReactFormState | undefined,
    deps: RenderRootDeps
): Promise<ReadableStream<Uint8Array>> => {
    const renderPromise = Promise.resolve(runWithNonce(nonce, () => deps.renderToReadableStream(root, {
        nonce,
        signal,
        formState,
        onError: (error: unknown) => {
            if (deps.dev && error !== undefined) console.error('[Hedhop SSR]', error)
        },
    }))).then((stream) => {
        if (signal?.aborted) cancelStream(stream)
        return stream
    })
    const html = await raceWithSignal(renderPromise, signal)

    if (!streaming) {
        try {
            await raceWithSignal(html.allReady, signal)
        } catch (error) {
            cancelStream(html)
            throw error
        }
    }
    return html
}

export const render = async (
    rsc: ReadableStream,
    clientEntry: string,
    nonce: string | undefined,
    streaming: boolean,
    signal: AbortSignal | undefined,
    formState: ReactFormState | undefined,
    deps: RenderDeps
): Promise<ReadableStream> => {
    const decoded = Promise.resolve(deps.createFromReadableStream<RscPayload>(rsc))
    const data = await raceWithSignal(decoded, signal)
    const html = await renderRoot(data.root, nonce, streaming, signal, formState, deps)
    return html.pipeThrough(createHtmlDocumentTransform({ clientEntry, nonce }))
}
