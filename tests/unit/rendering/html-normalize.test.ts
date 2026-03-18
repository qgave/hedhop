import { describe, expect, it } from 'vitest'
import { createHtmlNormalizeTransform } from '../../../src/rendering/html-normalize'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const run = async (chunks: string[]): Promise<string> => {
    const input = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    const reader = input.pipeThrough(createHtmlNormalizeTransform()).getReader()
    const out: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.push(value)
    }
    return decoder.decode(Buffer.concat(out))
}

describe('createHtmlNormalizeTransform', () => {
    const input =
        '<!DOCTYPE html><html lang="en"><head>' +
        '<meta charSet="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
        '<link rel="stylesheet" href="/a.css"/>' +
        '</head><body>' +
        '<form encType="multipart/form-data">' +
        '<input required="" disabled="" minLength="6" value="" data-x="a>b"/>' +
        '<button disabled="">Go</button>' +
        '<link rel="modulepreload" href="/a.js" fetchPriority="low"/>' +
        '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>' +
        '<!-- --><p>a &lt; b</p>' +
        '</form></body></html>'

    const expected =
        '<!DOCTYPE html><html lang="en"><head>' +
        '<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">' +
        '<link rel="stylesheet" href="/a.css">' +
        '</head><body>' +
        '<form enctype="multipart/form-data">' +
        '<input required disabled minlength="6" value="" data-x="a>b">' +
        '<button disabled>Go</button>' +
        '<link rel="modulepreload" href="/a.js" fetchpriority="low">' +
        '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>' +
        '<!-- --><p>a &lt; b</p>' +
        '</form></body></html>'

    it('normalizes React SSR tags and attributes while preserving hydration comments', async () => {
        expect(await run([input])).toBe(expected)
    })

    it('produces the same output when every character arrives in its own chunk', async () => {
        expect(await run([...input])).toBe(expected)
    })

    it('leaves raw script, style, textarea and title contents untouched', async () => {
        const raw =
            '<script>if (a < b && c > d) x = \'<meta charSet="UTF-8"/>\'</script>' +
            '<style>.x::before { content: "<input required=\\"\\"/>"; }</style>' +
            '<textarea><input required="" /></textarea>' +
            '<title>A < B &amp; C</title>'

        expect(await run([raw])).toBe(raw)
        expect(await run([...raw])).toBe(raw)
    })

    it('handles incomplete tags and malformed markup at the end of the stream', async () => {
        expect(await run(['<p>a &lt; b</p><input required=""'])).toBe('<p>a &lt; b</p><input required=""')
        expect(await run(['hello < world'])).toBe('hello < world')
    })

    it('preserves truncated raw, comment, end-tag, declaration and lone-lt input at EOF', async () => {
        const inputs = [
            '<script>const x = "<',
            '<!-- abc',
            '</div',
            '<!DOCTYPE',
            '<',
            '<p>ok</p><script>const x = "<',
        ]
        for (const input of inputs) {
            expect(await run([input])).toBe(input)
            expect(await run([...input])).toBe(input)
            const split = Math.max(1, Math.floor(input.length / 2))
            expect(await run([input.slice(0, split), input.slice(split)])).toBe(input)
        }
    })

    it('preserves custom and SVG attributes with existing casing', async () => {
        const html = await run(['<svg preserveAspectRatio="xMidYMid meet"><use data-id="x" href="#a"/></svg>'])
        expect(html).toBe('<svg preserveAspectRatio="xMidYMid meet"><use data-id="x" href="#a"/></svg>')
    })

    it('normalizes empty crossorigin attributes to anonymous', async () => {
        const html = await run(['<link rel="modulepreload" href="/a.js" crossorigin=""/>'])
        expect(html).toBe('<link rel="modulepreload" href="/a.js" crossorigin="anonymous">')
    })

    it('handles double, single and unquoted attribute values while keeping their quoting style', async () => {
        const input =
            '<div data-d=\'single\' data-s="double" data-u=unquoted ALIGN=center ' +
            'httpEquiv="refresh" acceptCharset="utf-8"></div>'
        const expected =
            '<div data-d=\'single\' data-s="double" data-u="unquoted" ALIGN="center" ' +
            'http-equiv="refresh" accept-charset="utf-8"></div>'

        expect(await run([input])).toBe(expected)
        expect(await run([...input])).toBe(expected)
    })

    it('normalizes boolean attributes unless they carry an explicit non-empty value', async () => {
        const input = '<button disabled="disabled" checked required="" hidden>Go</button>'
        const expected = '<button disabled="disabled" checked required hidden>Go</button>'

        expect(await run([input])).toBe(expected)
        expect(await run([...input])).toBe(expected)
    })

    it('drops self-closing slashes from all void elements and keeps them elsewhere', async () => {
        const input =
            '<area/><base/><br/><col/><embed/><hr/><img src="x" /><input/><link/><meta/>' +
            '<param/><source/><track/><wbr/><div/><custom-el/>'
        const expected =
            '<area><base><br><col><embed><hr><img src="x"><input><link><meta>' +
            '<param><source><track><wbr><div/><custom-el/>'

        expect(await run([input])).toBe(expected)
        expect(await run([...input])).toBe(expected)
    })

    it('normalizes crossorigin variants and preserves non-empty values', async () => {
        const input =
            '<link crossorigin="" crossorigin=\'\' crossOrigin="">' +
            '<script crossOrigin="use-credentials" crossorigin=\'anonymous\'></script>'
        const expected =
            '<link crossorigin="anonymous" crossorigin="anonymous" crossorigin="anonymous">' +
            '<script crossorigin="use-credentials" crossorigin=\'anonymous\'></script>'

        expect(await run([input])).toBe(expected)
        expect(await run([...input])).toBe(expected)
    })

    it('passes raw text with tags, comments and close-like tokens through untouched', async () => {
        const raw =
            '<script>/* <!-- </div> --> */ const x = "</scriptx>"; if (a < b && c > d) {}</script>' +
            '<style>/* <input required="" /> */ .a > .b { content: "<!-- -->"; }</style>' +
            '<textarea><!-- <meta charSet="UTF-8"/> --></textarea>' +
            '<title>a > b <!-- c --></title>'

        expect(await run([raw])).toBe(raw)
        expect(await run([...raw])).toBe(raw)
    })

    it('preserves hydration comments including markup-like content inside them', async () => {
        const input = '<!--$--><div><!-- <input required="" /> --></div><!--/$--><!-- a > b -->'
        expect(await run([input])).toBe(input)
        expect(await run([...input])).toBe(input)
    })

    it('handles comments and raw closing tags split across stream boundaries', async () => {
        const input = '<!-- react --><script>if (a > b) x = 1</script><p>ok</p>'
        const chunks = [input.slice(0, 4), input.slice(4, 16), input.slice(16, 31), input.slice(31)]
        expect(await run(chunks)).toBe(input)
    })
})
