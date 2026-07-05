import { renderToReadableStream } from 'react-dom/server.edge'
import { describe, expect, it } from 'vitest'
import { csrShell } from '../../../../src/entry-runtime/ssr/shell'

const decoder = new TextDecoder()

const readText = async (stream: ReadableStream): Promise<string> => {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value as Uint8Array)
    }
    return decoder.decode(Buffer.concat(chunks))
}

const deps = { renderToReadableStream }

describe('csrShell', () => {
    it('renders the fallback shell with the provided metadata, entry and nonce', async () => {
        const stream = await csrShell({ title: 'Hola' }, '/client.js', 'n1', deps)
        const html = await readText(stream)

        expect(html).toBe(
            '<!DOCTYPE html><html lang="en"><head>' +
            '<meta charset="UTF-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
            '<title>Hola</title>' +
            '<script type="module" src="/client.js" nonce="n1"></script>' +
            '</head><body><div id="eidra" class="hedhop-ssr-fallback"></div></body></html>'
        )
    })

    it('uses the Loading placeholder when metadata is missing or empty', async () => {
        const missing = await readText(await csrShell(undefined, '/entry.js', undefined, deps))
        const empty = await readText(await csrShell({ title: '' }, '/entry.js', undefined, deps))

        expect(missing).toContain('<title>Loading...</title>')
        expect(missing).toContain('<script type="module" src="/entry.js"></script>')
        expect(empty).toContain('<title>Loading...</title>')
        expect(empty).not.toContain('nonce=')
    })

    it('passes the nonce to the renderer options', async () => {
        const calls: unknown[] = []
        const stream = await csrShell({ title: 'x' }, '/entry.js', 'abc', {
            renderToReadableStream: async (node, options) => {
                calls.push([node, options])
                return renderToReadableStream(node, options)
            },
        })
        await readText(stream)
        const options = calls[0] as [unknown, { nonce?: string }]
        expect(options[1]).toEqual({ nonce: 'abc' })
    })
})
