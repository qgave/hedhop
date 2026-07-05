import { createHtmlDocumentTransform } from '../../rendering/html-normalize'
import type { PageMetadata as PageMeta } from '../../types'
import type { RenderToReadableStream } from './types'

export interface ShellDeps {
    renderToReadableStream: RenderToReadableStream
}

export const csrShell = async (
    meta: PageMeta | undefined,
    clientEntry: string,
    nonce: string | undefined,
    deps: ShellDeps
): Promise<ReadableStream> => {
    const stream = await deps.renderToReadableStream(
        <html lang="en">
            <head>
                <meta charSet="UTF-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                <title>{meta?.title || 'Loading...'}</title>
            </head>
            <body>
                <div id="eidra" className="hedhop-ssr-fallback"></div>
            </body>
        </html>,
        { nonce }
    )
    return stream.pipeThrough(createHtmlDocumentTransform({ clientEntry, nonce }))
}
