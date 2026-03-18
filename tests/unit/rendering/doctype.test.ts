import { describe, expect, it } from 'vitest'
import { createDoctypeTransform } from '../../../src/rendering/doctype'

async function run(chunks: string[]): Promise<string> {
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    return await new Response(stream.pipeThrough(createDoctypeTransform())).text()
}

describe('createDoctypeTransform', () => {
    it('adds exactly one doctype', async () => {
        const html = await run(['<html><head></head><body>ok</body></html>'])
        expect(html.match(/<!DOCTYPE html>/gi)).toHaveLength(1)
        expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    })

    it('does not duplicate an existing doctype', async () => {
        const html = await run(['<!DOCTYPE html><html><body>ok</body></html>'])
        expect(html.match(/<!DOCTYPE html>/gi)).toHaveLength(1)
    })

    it('handles tags split across chunks', async () => {
        const html = await run(['<html><body>Hel', 'lo</body></html>'])
        expect(html).toContain('Hello')
        expect(html.match(/<!DOCTYPE html>/gi)).toHaveLength(1)
    })

    it('flushes a pending fragment without a closing tag', async () => {
        const html = await run(['<html'])
        expect(html).toContain('<!DOCTYPE html>')
        expect(html).toContain('<html')
    })

    it('normalizes preload stylesheet hints', async () => {
        const html = await run(['<html><head><link rel="preload" as="stylesheet" href="/x.css"></head></html>'])
        expect(html).toContain('as="style"')
        expect(html).not.toContain('as="stylesheet"')
    })

    it('normalizes single-quoted preload hints split per character', async () => {
        const input = "<html><head><link rel='preload' as='stylesheet' href='/x.css'></head></html>"
        const html = await run([...input])
        expect(html.match(/<!DOCTYPE html>/gi)).toHaveLength(1)
        expect(html).toContain('<link rel=\'preload\' as="style" href=\'/x.css\'>')
        expect(html).not.toContain('stylesheet')
    })

    it('keeps a lowercase doctype after leading whitespace', async () => {
        const html = await run(['  <!doctype html><html><body>ok</body></html>'])
        expect(html.match(/<!doctype html>/gi)).toHaveLength(1)
        expect(html.startsWith('  <!doctype html>')).toBe(true)
    })

    it('normalizes preload stylesheet hints regardless of attribute order and rel tokens', async () => {
        const reordered = await run([
            '<html><head><link as="stylesheet" rel="preload" href="/x.css"></head></html>',
        ])
        expect(reordered).toContain('<link as="style" rel="preload" href="/x.css">')
        expect(reordered).not.toContain('as="stylesheet"')

        const tokens = await run([
            '<html><head><link rel="preload alternate" as="stylesheet" href="/x.css"></head></html>',
        ])
        expect(tokens).toContain('<link rel="preload alternate" as="style" href="/x.css">')
        expect(tokens).not.toContain('as="stylesheet"')

        const mixed = await run([
            '<html><head><link REL="Preload" HREF="/x.css" AS="STYLEsheet"></head></html>',
        ])
        expect(mixed).toContain('<link REL="Preload" HREF="/x.css" as="style">')
        expect(mixed).not.toContain('STYLEsheet')
    })

    it('does not rewrite preload hints for non-stylesheet resources', async () => {
        const html = await run([
            '<html><head><link rel="preload" as="script" href="/x.js"></head></html>',
        ])
        expect(html).toContain('as="script"')
        expect(html).not.toContain('as="style"')
    })

    it('normalizes unquoted rel=preload as=stylesheet hints', async () => {
        const input = '<html><head><link rel=preload as=stylesheet href=/x.css></head></html>'
        const html = await run([input])
        expect(html).toBe('<!DOCTYPE html><html><head><link rel=preload as="style" href=/x.css></head></html>')
        expect(await run([...input])).toBe(html)
    })

    it('normalizes preload stylesheet hints containing > inside quoted attributes', async () => {
        const doubleQuoted = '<html><head><link rel="preload" title="a>b" as="stylesheet" href="/x.css"></head></html>'
        const singleQuoted = "<html><head><link rel='preload' title='a>b' as='stylesheet' href='/x.css'></head></html>"

        const expectedDouble =
            '<!DOCTYPE html><html><head><link rel="preload" title="a>b" as="style" href="/x.css"></head></html>'
        const expectedSingle =
            "<!DOCTYPE html><html><head><link rel='preload' title='a>b' as=\"style\" href='/x.css'></head></html>"

        expect(await run([doubleQuoted])).toBe(expectedDouble)
        expect(await run([...doubleQuoted])).toBe(expectedDouble)
        expect(await run([singleQuoted])).toBe(expectedSingle)
        expect(await run([...singleQuoted])).toBe(expectedSingle)
    })

    it('normalizes self-closing unquoted as=stylesheet/> without corrupting quoted attributes', async () => {
        const selfClosing = '<html><head><link rel=preload as=stylesheet/></head></html>'
        expect(await run([selfClosing])).toBe('<!DOCTYPE html><html><head><link rel=preload as="style"/></head></html>')
        expect(await run([...selfClosing])).toBe('<!DOCTYPE html><html><head><link rel=preload as="style"/></head></html>')

        const misleadingAs = '<html><head><link title=" as=stylesheet " rel="preload" as="script" href="/x.js"></head></html>'
        expect(await run([misleadingAs])).toBe(`<!DOCTYPE html>${misleadingAs}`)

        const misleadingRel = '<html><head><link title=" rel=preload " as="stylesheet" href="/x.css"></head></html>'
        expect(await run([misleadingRel])).toBe(`<!DOCTYPE html>${misleadingRel}`)

        const bothQuotedAndReal =
            '<html><head><link title=" as=stylesheet " rel="preload" as="stylesheet" href="/x.css"></head></html>'
        expect(await run([bothQuotedAndReal])).toBe(
            '<!DOCTYPE html><html><head><link title=" as=stylesheet " rel="preload" as="style" href="/x.css"></head></html>'
        )
    })

    it('streams chunks progressively with comments and raw text containing quotes or <', async () => {
        const encoder = new TextEncoder()
        const decoder = new TextDecoder()

        const collectPerWrite = async (chunks: string[]): Promise<string[]> => {
            const transform = createDoctypeTransform()
            const writer = transform.writable.getWriter()
            const reader = transform.readable.getReader()
            const emitted: string[] = []

            const readBeforeClose = async (): Promise<string | null> => {
                let timer: ReturnType<typeof setTimeout> | undefined
                const timeout = new Promise<'timeout'>((resolve) => {
                    timer = setTimeout(() => resolve('timeout'), 100)
                })
                try {
                    const result = await Promise.race([reader.read(), timeout])
                    if (result === 'timeout') {
                        throw new Error('Expected chunk to be emitted before EOF')
                    }
                    if (result.done || !result.value) return null
                    return decoder.decode(result.value, { stream: true })
                } finally {
                    if (timer !== undefined) clearTimeout(timer)
                }
            }

            try {
                for (const chunk of chunks) {
                    const writePromise = writer.write(encoder.encode(chunk))
                    const piece = await readBeforeClose()
                    await writePromise
                    if (piece !== null) emitted.push(piece)
                }
            } finally {
                await writer.close()
                while (true) {
                    const next = await reader.read()
                    if (next.done) break
                    emitted.push(decoder.decode(next.value, { stream: true }))
                }
                const tail = decoder.decode()
                if (tail) emitted.push(tail)
            }

            return emitted
        }

        const cases: Array<[string, string]> = [
            ["<!DOCTYPE html><!-- don't --><p>hi</p>", '<div>next</div>'],
            ['<!DOCTYPE html><!-- a "b --><p>hi</p>', '<div data-x="1">end</div>'],
            ["<!DOCTYPE html><script>const x = '<a';</script><p>hi</p>", '<div>end</div>'],
        ]

        for (const [firstChunk, secondChunk] of cases) {
            const emitted = await collectPerWrite([firstChunk, secondChunk])
            expect(emitted).toEqual([firstChunk, secondChunk])
        }
    })
})
