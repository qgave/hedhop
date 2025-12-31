import { renderToReadableStream } from 'react-dom/server.edge'
import React from 'react'
import type { PageMetadata as PageMeta } from '../../dist/server.js'
import { createDoctypeTransform } from '../../dist/server.js'

export interface ServerRenderOptions {
    enableStreaming?: boolean
}

const dev = import.meta.env?.DEV ?? false

async function csrShell(meta: PageMeta | undefined, bootstrap: string) {
    const stream = await renderToReadableStream(
        <html lang="en">
            <head>
                <meta charSet="UTF-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                <title>{meta?.title || 'Loading...'}</title>
            </head>
            <body>
                <div id="app-root" data-ssr-fallback="true"></div>
            </body>
        </html>,
        { bootstrapScriptContent: bootstrap }
    )
    return stream.pipeThrough(createDoctypeTransform())
}

function ssrRoot(rsc: ReadableStream) {
    let node: Promise<React.ReactNode> | undefined
    return function Root() {
        node ??= import('@vitejs/plugin-rsc/ssr').then(m => m.createFromReadableStream<React.ReactNode>(rsc))
        return React.use(node)
    }
}

function staticHtml(html: string) {
    const response = new Response(html)
    if (!response.body) throw new Error('Failed to create response body')
    return response.body.pipeThrough(createDoctypeTransform())
}

async function render(rsc: ReadableStream, bootstrap: string, streaming: boolean): Promise<ReadableStream> {
    const Root = ssrRoot(rsc)

    if (!streaming) {
        const { renderToString } = await import('react-dom/server')
        return staticHtml(renderToString(<Root />))
    }

    const opts = {
        bootstrapScriptContent: bootstrap,
        onError: dev ? (e: unknown) => console.error('[Hedhop SSR]', e) : undefined,
    }

    const stream = await renderToReadableStream(<Root />, opts)
    await stream.allReady
    return stream.pipeThrough(createDoctypeTransform())
}

export async function handleSsr(
    rsc: ReadableStream,
    meta?: PageMeta,
    opts: ServerRenderOptions = {}
): Promise<ReadableStream> {
    const { enableStreaming = true } = opts
    const bootstrap = await import.meta.viteRsc.loadBootstrapScriptContent('index')

    const [primary, backup] = dev ? rsc.tee() : [rsc, null]

    try {
        return await render(primary, bootstrap, enableStreaming)
    } catch (err) {
        if (dev) console.error('[Hedhop SSR] primary render failed:', err)

        if (backup) {
            try {
                return await render(backup, bootstrap, enableStreaming)
            } catch (err2) {
                if (dev) console.error('[Hedhop SSR] backup render failed:', err2)
            }
        }
    }

    return csrShell(meta, bootstrap)
}

declare global {
    interface ImportMeta {
        viteRsc: {
            loadBootstrapScriptContent(id: string): Promise<string>
        }
    }
}
