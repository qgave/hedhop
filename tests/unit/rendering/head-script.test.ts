import { describe, expect, it } from 'vitest'
import { createHeadScriptTransform } from '../../../src/rendering/head-script'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const runTransform = async (
    chunks: string[],
    options: { src: string; nonce?: string }
): Promise<string> => {
    const input = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    const reader = input.pipeThrough(createHeadScriptTransform(options)).getReader()
    const out: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.push(value)
    }
    return decoder.decode(Buffer.concat(out))
}

describe('createHeadScriptTransform', () => {
    it('injects the external bootstrap script before </head>', async () => {
        const html = await runTransform(
            ['<!DOCTYPE html><html><head><title>x</title></head><body>ok</body></html>'],
            { src: '/assets/entry.js', nonce: 'abc' }
        )

        expect(html).toContain(
            '<head><title>x</title><script type="module" src="/assets/entry.js" nonce="abc"></script></head>'
        )
        expect(html.indexOf('<script')).toBeLessThan(html.indexOf('</head>'))
    })

    it('handles a </head> marker split across chunks and escapes attributes', async () => {
        const html = await runTransform(
            ['<html><head><title>x</title></he', 'ad><body>ok</body></html>'],
            { src: '/a"b.js', nonce: 'n&1' }
        )

        expect(html).toContain(
            '<script type="module" src="/a&quot;b.js" nonce="n&amp;1"></script></head><body>'
        )
    })

    it('handles the whole document arriving one character at a time and omits an empty nonce', async () => {
        const input = '<html><head><title>x</title></head><body>ok</body></html>'
        const script = '<script type="module" src="/entry.js"></script>'

        expect(await runTransform([...input], { src: '/entry.js' })).toBe(
            `<html><head><title>x</title>${script}</head><body>ok</body></html>`
        )
        expect(await runTransform([...input], { src: '/entry.js', nonce: '' })).toBe(
            `<html><head><title>x</title>${script}</head><body>ok</body></html>`
        )
    })

    it('appends the script once when no closing head exists', async () => {
        const html = await runTransform(['<html><bo', 'dy>ok</body></html>'], { src: '/entry.js' })
        expect(html).toBe(
            '<html><body>ok</body></html><script type="module" src="/entry.js"></script>'
        )
    })

    it('escapes angle brackets and markup-sensitive characters in script attributes', async () => {
        const html = await runTransform(['<html><head></head><body></body></html>'], {
            src: '/assets/a<b>c&d"e.js',
            nonce: 'n<o>n&"ce',
        })

        expect(html).toContain(
            '<script type="module" src="/assets/a&lt;b&gt;c&amp;d&quot;e.js" ' +
                'nonce="n&lt;o&gt;n&amp;&quot;ce"></script></head>'
        )
        expect(html).not.toContain('/assets/a<b>')
        expect(html).not.toContain('n<o>')
    })

    it('injects only before the first </head> when repeated or split at every boundary', async () => {
        const input = '<html><head><title>x</title></head></body></head>'
        const script = '<script type="module" src="/entry.js"></script>'
        const expected =
            `<html><head><title>x</title>${script}</head></body></head>`

        expect(await runTransform([...input], { src: '/entry.js' })).toBe(expected)
        expect(await runTransform(['<html><head><title>x</title></he', 'ad></body></head>'], { src: '/entry.js' })).toBe(
            expected
        )
    })
})
