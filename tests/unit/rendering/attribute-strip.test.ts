import { describe, expect, it } from 'vitest'
import { createAttributeStripTransform } from '../../../src/rendering/attribute-strip'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const run = async (chunks: string[], attribute: string): Promise<string> => {
    const input = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
            controller.close()
        },
    })
    const reader = input.pipeThrough(createAttributeStripTransform(attribute)).getReader()
    const out: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.push(value)
    }
    return decoder.decode(Buffer.concat(out))
}

describe('createAttributeStripTransform', () => {
    it('removes an attribute split across chunks and keeps surrounding markup', async () => {
        const html = await run(
            ['<link rel="stylesheet" href="/a.css" data-rsc-', 'css-href="/a.css" data-x="1">'],
            'data-rsc-css-href'
        )

        expect(html).toBe('<link rel="stylesheet" href="/a.css" data-x="1">')
    })

    it('removes multiple occurrences', async () => {
        const html = await run(
            ['<link a="1" data-rsc-css-href="/a.css"><link b="2" data-rsc-css-href="/b.css">'],
            'data-rsc-css-href'
        )

        expect(html).toBe('<link a="1"><link b="2">')
    })

    it('removes attributes when every character arrives in its own chunk', async () => {
        const input = '<link a="1" data-precedence="1" data-rsc-css-href="/a.css" href="/b.css">'

        expect(await run([...input], 'data-precedence')).toBe(
            '<link a="1" data-rsc-css-href="/a.css" href="/b.css">'
        )
        expect(await run([...input], 'data-rsc-css-href')).toBe(
            '<link a="1" data-precedence="1" href="/b.css">'
        )
    })

    it('keeps attributes whose names only partially match', async () => {
        const input = '<link data-x="1" data-precedence-extra="2">'
        const chunks = ['<link data-x="1" data-precedence-', 'extra="2">']
        expect(await run(chunks, 'data-precedence')).toBe(input)
    })

    it('drops an unterminated quoted attribute at EOF without losing preceding markup', async () => {
        expect(await run(['<link data-precedence="'], 'data-precedence')).toBe('<link')
        expect(await run(['<link a="1" data-precedence="1'], 'data-precedence')).toBe('<link a="1"')

        const input = '<link a="1" data-precedence="'
        expect(await run([...input], 'data-precedence')).toBe('<link a="1"')
    })

    it('only strips double-quoted attributes with a leading space', async () => {
        const input = "<link data-precedence='1' data-precedence=2>"
        expect(await run([input], 'data-precedence')).toBe(input)
        expect(await run([...input], 'data-precedence')).toBe(input)
    })
})
