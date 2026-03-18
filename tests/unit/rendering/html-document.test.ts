import { describe, expect, it } from 'vitest'
import { createHtmlDocumentTransform } from '../../../src/rendering/html-normalize'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const run = async (chunks: string[], options: { clientEntry: string; nonce?: string }): Promise<string> => {
    const input = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    const reader = input.pipeThrough(createHtmlDocumentTransform(options)).getReader()
    const out: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.push(value)
    }
    return decoder.decode(Buffer.concat(out))
}

describe('createHtmlDocumentTransform', () => {
    const options = { clientEntry: '/assets/entry.js', nonce: 'abc&1' }
    const script = '<script type="module" src="/assets/entry.js" nonce="abc&amp;1"></script>'
    const input =
        '<html><head>' +
        '<link rel="preload" as="stylesheet" href="/app.css" data-rsc-css-href="/app.css" data-precedence="1"/>' +
        '</head><body><input required=""/></body></html>'
    const expected =
        `<!DOCTYPE html><html><head><link rel="preload" as="style" href="/app.css">${script}</head>` +
        '<body><input required></body></html>'

    it('injects the head script, strips transport attrs, fixes preload and normalizes markup', async () => {
        const html = await run([input], options)
        expect(html).toBe(expected)
        expect(html).not.toContain('data-rsc-css-href')
        expect(html).not.toContain('data-precedence')
        expect(html).toContain('as="style"')
        expect(html).toContain(script)
    })

    it('produces the same output when every character arrives in its own chunk', async () => {
        expect(await run([...input], options)).toBe(expected)
    })

    it('keeps an existing doctype and injects once even if markup is split', async () => {
        const html = await run(
            ['<!DOCTYPE html><html><he', 'ad></head><body></body></html>'],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe('<!DOCTYPE html><html><head><script type="module" src="/entry.js"></script></head><body></body></html>')
    })

    it('appends the script when no closing head exists', async () => {
        const html = await run(['<p>plain</p>'], { clientEntry: '/entry.js' })
        expect(html).toBe('<!DOCTYPE html><p>plain</p><script type="module" src="/entry.js"></script>')
    })

    it('strips transport attributes regardless of case or quoting style', async () => {
        const html = await run(
            [
                '<html><head>' +
                    '<link rel="preload" as="stylesheet" href="/a.css" ' +
                    'DATA-RSC-CSS-HREF=\'/a.css\' data-precedence=1>' +
                    '</head><body></body></html>',
            ],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe(
            '<!DOCTYPE html><html><head>' +
                '<link rel="preload" as="style" href="/a.css">' +
                '<script type="module" src="/entry.js"></script>' +
                '</head><body></body></html>'
        )
    })

    it('fixes preload hints with reordered or mixed-case attributes', async () => {
        const html = await run(
            ['<head><link as="STYLEsheet" rel="preload alternate" href="/a.css"></head>'],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe(
            '<!DOCTYPE html><head>' +
                '<link as="style" rel="preload alternate" href="/a.css">' +
                '<script type="module" src="/entry.js"></script>' +
                '</head>'
        )
    })

    it('keeps leading whitespace and an existing lowercase doctype', async () => {
        const html = await run(
            ['  ', '<!doc', 'type html><html><head></head><body>ok</body></html>'],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe(
            '  <!doctype html><html><head>' +
                '<script type="module" src="/entry.js"></script>' +
                '</head><body>ok</body></html>'
        )
    })

    it('prepends a doctype when the first chunks are shorter than the doctype probe', async () => {
        const html = await run(['<ht', 'ml><head></he', 'ad><body>ok</body></html>'], {
            clientEntry: '/entry.js',
        })
        expect(html).toBe(
            '<!DOCTYPE html><html><head>' +
                '<script type="module" src="/entry.js"></script>' +
                '</head><body>ok</body></html>'
        )
    })

    it('injects before a closing head tag with whitespace or uppercase casing', async () => {
        const html = await run(['<html><head></HEAD ><body>ok</body></html>'], {
            clientEntry: '/entry.js',
        })
        expect(html).toBe(
            '<!DOCTYPE html><html><head>' +
                '<script type="module" src="/entry.js"></script>' +
                '</HEAD ><body>ok</body></html>'
        )
    })

    it('moves head stylesheet links after metadata and csp-nonce, before the client entry script', async () => {
        const styledInput =
            '<html><head>' +
            '<meta charSet="UTF-8"/>' +
            '<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
            '<link rel="stylesheet" crossorigin="anonymous" nonce="n1" href="/src/style.css" ' +
            'data-rsc-css-href="/src/style.css" data-precedence="1"/>' +
            '<title>Login - Hedhop Framework</title>' +
            '<meta name="description" content="Inicia sesión"/>' +
            '<meta property="og:title" content="Login - Hedhop Framework">' +
            '<meta property="csp-nonce" content="n1">' +
            '</head><body></body></html>'
        const styledExpected =
            '<!DOCTYPE html><html><head>' +
            '<meta charset="UTF-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
            '<title>Login - Hedhop Framework</title>' +
            '<meta name="description" content="Inicia sesión">' +
            '<meta property="og:title" content="Login - Hedhop Framework">' +
            '<meta property="csp-nonce" content="n1">' +
            '<link rel="stylesheet" crossorigin="anonymous" nonce="n1" href="/src/style.css">' +
            script +
            '</head><body></body></html>'

        expect(await run([styledInput], options)).toBe(styledExpected)
        expect(await run([...styledInput], options)).toBe(styledExpected)
    })

    it('preserves order across multiple stylesheet links and leaves other head links in place', async () => {
        const html = await run(
            [
                '<html><head>' +
                    '<link rel="stylesheet" href="/a.css">' +
                    '<link rel="modulepreload" href="/a.js">' +
                    '<link rel="alternate stylesheet" href="/b.css">' +
                    '<meta name="description" content="x">' +
                    '</head><body></body></html>',
            ],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe(
            '<!DOCTYPE html><html><head>' +
                '<link rel="modulepreload" href="/a.js">' +
                '<meta name="description" content="x">' +
                '<link rel="stylesheet" href="/a.css">' +
                '<link rel="alternate stylesheet" href="/b.css">' +
                '<script type="module" src="/entry.js"></script>' +
                '</head><body></body></html>'
        )
    })

    it('does not rewrite preload hints for non-stylesheet resources', async () => {
        const html = await run(
            [
                '<html><head>' +
                    '<link rel="preload" as="script" href="/app.js">' +
                    '<link rel="preload" as="font" href="/font.woff2">' +
                    '</head><body></body></html>',
            ],
            { clientEntry: '/entry.js' }
        )
        expect(html).toBe(
            '<!DOCTYPE html><html><head>' +
                '<link rel="preload" as="script" href="/app.js">' +
                '<link rel="preload" as="font" href="/font.woff2">' +
                '<script type="module" src="/entry.js"></script>' +
                '</head><body></body></html>'
        )
        expect(html).not.toContain('as="style"')
    })

    it('emits deferred head stylesheets before the entry script when </head> is missing', async () => {
        const input =
            '<html><head><link rel="stylesheet" href="/a.css"><body><p>ok</p></body></html>'
        const expected =
            '<!DOCTYPE html><html><head><body><p>ok</p></body></html>' +
            '<link rel="stylesheet" href="/a.css">' +
            '<script type="module" src="/entry.js"></script>'

        const html = await run([input], { clientEntry: '/entry.js' })
        expect(html).toBe(expected)
        expect(await run([...input], { clientEntry: '/entry.js' })).toBe(expected)
        expect(html.indexOf('<link rel="stylesheet" href="/a.css">')).toBeLessThan(
            html.indexOf('<script type="module"')
        )
    })

    it('does not duplicate head injection when </head> appears more than once', async () => {
        const input =
            '<html><head><link rel="stylesheet" href="/a.css"></head></head><body>ok</body></html>'
        const expected =
            '<!DOCTYPE html><html><head>' +
            '<link rel="stylesheet" href="/a.css">' +
            '<script type="module" src="/entry.js"></script>' +
            '</head></head><body>ok</body></html>'

        const html = await run([input], { clientEntry: '/entry.js' })
        expect(html).toBe(expected)
        expect(await run([...input], { clientEntry: '/entry.js' })).toBe(expected)
        expect(html.split('<script').length - 1).toBe(1)
        expect(html.split('rel="stylesheet"').length - 1).toBe(1)
    })

    it('rewrites unquoted rel=preload as=stylesheet hints and handles > inside quoted attributes', async () => {
        const raw =
            '<html><head>' +
            '<link rel=preload as=stylesheet title="a>b" href=/app.css data-precedence=1>' +
            '</head><body></body></html>'
        const expected =
            '<!DOCTYPE html><html><head>' +
            '<link rel="preload" as="style" title="a>b" href="/app.css">' +
            '<script type="module" src="/entry.js"></script>' +
            '</head><body></body></html>'

        const html = await run([raw], { clientEntry: '/entry.js' })
        expect(html).toBe(expected)
        expect(await run([...raw], { clientEntry: '/entry.js' })).toBe(expected)
    })
})
