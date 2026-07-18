// SSR entry: converts the RSC stream into HTML and injects the client entry.
import { renderToReadableStream } from 'react-dom/server.edge'
import {
    createFromReadableStream,
    getClientEntryUrl,
    setResourceOptionsCallback,
} from '@vitejs/plugin-rsc/ssr'
import { getNonce } from 'hedhop/server'
import type { PageMetadata as PageMeta } from 'hedhop/server'
import { createHandleSsr, type ServerRenderOptions } from '#entry-runtime/ssr'

declare global {
    interface ImportMeta {
        viteRsc: {
            loadModule<T>(layer: string, id: string): Promise<T>
        }
    }
}

declare const __HEDHOP_DEV_CLIENT_ENTRY_SHORT_PATH__: string
declare const __HEDHOP_DEV_CLIENT_ENTRY_VIRTUAL_PATH__: string

const dev = import.meta.env?.DEV ?? false

const getClientEntryUrlForEnvironment = (): string => {
    const url = getClientEntryUrl()
    return dev
        ? url.replace(__HEDHOP_DEV_CLIENT_ENTRY_VIRTUAL_PATH__, __HEDHOP_DEV_CLIENT_ENTRY_SHORT_PATH__)
        : url
}

setResourceOptionsCallback(() => ({ nonce: getNonce() }))

const runSsr = createHandleSsr({
    dev,
    getClientEntryUrl: getClientEntryUrlForEnvironment,
    renderToReadableStream,
    createFromReadableStream: <T,>(stream: ReadableStream) =>
        createFromReadableStream<T>(stream as ReadableStream<Uint8Array>),
})

export const handleSsr = (
    rsc: ReadableStream,
    meta?: PageMeta,
    opts: ServerRenderOptions = {}
): Promise<ReadableStream> => runSsr(rsc, meta, opts)
