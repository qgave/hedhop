import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createHtmlDocumentTransform, createHtmlNormalizeTransform } from '../../src/rendering/html-normalize'
import { assertProperty } from './helpers'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

type TransformFactory = () => TransformStream<Uint8Array, Uint8Array>

const runChunks = async (factory: TransformFactory, chunks: Uint8Array[]): Promise<string> => {
    const input = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk)
            controller.close()
        },
    })
    const reader = input.pipeThrough(factory()).getReader()
    const out: Uint8Array[] = []
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        out.push(value)
    }
    return decoder.decode(Buffer.concat(out))
}

const runWhole = (factory: TransformFactory, text: string): Promise<string> =>
    runChunks(factory, [encoder.encode(text)])

const runStrings = (factory: TransformFactory, chunks: string[]): Promise<string> =>
    runChunks(factory, chunks.map((chunk) => encoder.encode(chunk)))

const partitionText = (text: string, cuts: number[]): string[] => {
    const codePoints = [...text]
    const boundaries = [...new Set(cuts.map((cut) => Math.min(Math.max(cut, 0), codePoints.length)))]
        .filter((cut) => cut > 0)
        .sort((a, b) => a - b)
    const chunks: string[] = []
    let start = 0
    for (const boundary of boundaries) {
        if (boundary > start) chunks.push(codePoints.slice(start, boundary).join(''))
        start = boundary
    }
    if (start < codePoints.length) chunks.push(codePoints.slice(start).join(''))
    return chunks.length > 0 ? chunks : ['']
}

const partitionBytes = (bytes: Uint8Array, cuts: number[]): Uint8Array[] => {
    const boundaries = [...new Set(cuts.map((cut) => Math.min(Math.max(cut, 0), bytes.length)))]
        .filter((cut) => cut > 0)
        .sort((a, b) => a - b)
    const chunks: Uint8Array[] = []
    let start = 0
    for (const boundary of boundaries) {
        if (boundary > start) chunks.push(bytes.slice(start, boundary))
        start = boundary
    }
    if (start < bytes.length) chunks.push(bytes.slice(start))
    return chunks.length > 0 ? chunks : [bytes]
}

const textArb = fc
    .array(
        fc.constantFrom(
            'a', 'b', 'Z', '0', ' ', '.', ',', ':', '/', '=', '?', '!', '&amp;', '&lt;',
            'é', '你好', '🚀', '"', "'"
        ),
        { maxLength: 10 }
    )
    .map((parts) => parts.join(''))

const booleanAttrArb = fc.constantFrom(
    ' required',
    ' disabled',
    ' checked',
    ' hidden',
    ' required=""',
    ' disabled="disabled"',
    ' crossorigin=""'
)

const quotedAttrArb = fc
    .tuple(
        fc.constantFrom(
            'id', 'class', 'data-x', 'data-q', 'charSet', 'httpEquiv', 'acceptCharset',
            'fetchPriority', 'minLength', 'crossorigin', 'rel', 'as', 'href', 'value', 'ALIGN'
        ),
        fc.constantFrom('"', "'"),
        fc.stringMatching(/^[A-Za-z0-9 _.:/@>=-]{0,10}$/)
    )
    .map(([name, quote, value]) => ` ${name}=${quote}${value}${quote}`)

const unquotedAttrArb = fc
    .tuple(
        fc.constantFrom('id', 'class', 'data-x', 'data-q', 'value', 'href', 'rel', 'as'),
        fc.stringMatching(/^[A-Za-z0-9._:-]{1,10}$/)
    )
    .map(([name, value]) => ` ${name}=${value}`)

const attributeArb = fc.oneof(booleanAttrArb, quotedAttrArb, unquotedAttrArb)
const attributesArb = fc
    .array(attributeArb, { maxLength: 3 })
    .map((attributes) => attributes.join(''))

const nonRawTags = [
    'div', 'p', 'span', 'section', 'article', 'form', 'button', 'svg', 'path',
    'custom-el', 'h1', 'a', 'input', 'img', 'br', 'link', 'meta', 'area', 'hr'
]

const startTagArb = fc
    .tuple(fc.constantFrom(...nonRawTags), attributesArb, fc.boolean())
    .map(([tag, attributes, selfClosing]) => `<${tag}${attributes}${selfClosing ? '/' : ''}>`)

const endTagArb = fc
    .constantFrom(...nonRawTags.map((tag) => (tag === 'path' ? 'svg' : tag)))
    .map((tag) => `</${tag}>`)

const explicitFragments = [
    '<!DOCTYPE html>',
    '<!-- -->',
    '<!--$-->',
    '<!--/$-->',
    '<!-- react -->',
    '<!-- <input required="" /> -->',
    '<!-- a > b -->',
    '<link rel="preload" as="stylesheet" href="/app.css" data-rsc-css-href="/app.css" data-precedence="1"/>',
    '<link rel=preload as=stylesheet title="a>b" href=/unquoted.css data-precedence=2>',
    "<link rel=\"stylesheet\" href=\"/a.css\" DATA-RSC-CSS-HREF='/b.css' data-precedence=2>",
    '<div data-rsc-css-href="x" data-precedence="y">',
    '<script>if (a < b && c > d) x = "</scriptx>";</script>',
    '<style>.x::before { content: "<input required=\\"\\"/>"; }</style>',
    '<textarea><input required="" /></textarea>',
    '<title>A < B &amp; C</title>',
    'hello < world',
    'a > b & c',
    '1 < 2 > 0',
]

const generatedCommentArb = fc
    .tuple(
        fc.constantFrom('', '$', '/$', ' react '),
        fc.stringMatching(/^[A-Za-z0-9 _.:/@=]{0,12}$/)
    )
    .map(([prefix, body]) => `<!--${prefix}${body}-->`)

const fragmentArb = fc.oneof(
    textArb,
    startTagArb,
    endTagArb,
    generatedCommentArb,
    fc.constantFrom(...explicitFragments)
)

const htmlArb = fc
    .array(fragmentArb, { maxLength: 5 })
    .map((fragments) => fragments.join(''))

const leadingArb = fc.constantFrom('', '  ', '\n', '\ufeff')
const doctypeArb = fc.constantFrom('', '<!DOCTYPE html>', '<!doctype html>', '  <!DOCTYPE html>')

const documentArb = fc
    .record({
        leading: leadingArb,
        doctype: doctypeArb,
        hasHead: fc.boolean(),
        closeHead: fc.boolean(),
        head: fc.array(fragmentArb, { maxLength: 3 }),
        body: fc.array(fragmentArb, { maxLength: 4 }),
    })
    .map(({ leading, doctype, hasHead, closeHead, head, body }) => {
        const headMarkup = hasHead
            ? `<head>${head.join('')}${closeHead ? '</head>' : ''}`
            : head.join('')
        return `${leading}${doctype}<html>${headMarkup}<body>${body.join('')}</body></html>`
    })

const documentOptions = { clientEntry: '/assets/prop-entry.js', nonce: 'abc&1' }
const injectedScript = '<script type="module" src="/assets/prop-entry.js" nonce="abc&amp;1"></script>'

describe('streaming HTML normalization properties', () => {
    it('produces identical output for whole, character, text-partitioned and byte-partitioned input', async () => {
        const cutsArb = fc.array(fc.nat({ max: 600 }), { maxLength: 8 })
        const byteCutsArb = fc.array(fc.nat({ max: 1800 }), { maxLength: 16 })
        await assertProperty(
            fc.property(htmlArb, cutsArb, byteCutsArb, async (html, cuts, byteCuts) => {
                const factory: TransformFactory = createHtmlNormalizeTransform
                const whole = await runWhole(factory, html)
                const charByChar = await runStrings(factory, [...html])
                const textChunks = await runStrings(factory, partitionText(html, cuts))
                const byteChunks = await runChunks(
                    factory,
                    partitionBytes(encoder.encode(html), byteCuts)
                )

                expect(charByChar).toBe(whole)
                expect(textChunks).toBe(whole)
                expect(byteChunks).toBe(whole)
            })
        )
    })

    it('is idempotent when normalized output is normalized again', async () => {
        await assertProperty(
            fc.property(htmlArb, async (html) => {
                const once = await runWhole(createHtmlNormalizeTransform, html)
                const twice = await runWhole(createHtmlNormalizeTransform, once)
                expect(twice).toBe(once)
            })
        )
    })

    it('documents transform is chunk-invariant, injects the client script once and strips transport attrs', async () => {
        const cutsArb = fc.array(fc.nat({ max: 800 }), { maxLength: 8 })
        await assertProperty(
            fc.property(documentArb, cutsArb, async (documentHtml, cuts) => {
                const factory: TransformFactory = () => createHtmlDocumentTransform(documentOptions)
                const whole = await runWhole(factory, documentHtml)
                const charByChar = await runStrings(factory, [...documentHtml])
                const textChunks = await runStrings(factory, partitionText(documentHtml, cuts))
                const byteChunks = await runChunks(
                    factory,
                    partitionBytes(encoder.encode(documentHtml), [...cuts, ...cuts.map((cut) => cut * 2)])
                )

                expect(charByChar).toBe(whole)
                expect(textChunks).toBe(whole)
                expect(byteChunks).toBe(whole)
                expect(whole.trimStart().toLowerCase().startsWith('<!doctype html>')).toBe(true)
                expect(whole.split(injectedScript)).toHaveLength(2)
                expect(whole.toLowerCase()).not.toContain('data-rsc-css-href')
                expect(whole.toLowerCase()).not.toContain('data-precedence')
            })
        )
    })

    it('document transform output is already normalized and preserves non-script invariants on re-pass', async () => {
        await assertProperty(
            fc.property(documentArb, async (documentHtml) => {
                const docFactory: TransformFactory = () => createHtmlDocumentTransform(documentOptions)
                const once = await runWhole(docFactory, documentHtml)
                const normalized = await runWhole(createHtmlNormalizeTransform, once)
                const twice = await runWhole(docFactory, once)

                expect(normalized).toBe(once)
                expect(twice.trimStart().toLowerCase().startsWith('<!doctype html>')).toBe(true)
                expect(twice.toLowerCase().match(/<!doctype html>/g)).toHaveLength(
                    once.toLowerCase().match(/<!doctype html>/g)?.length ?? 0
                )
                expect(twice.toLowerCase()).not.toContain('data-rsc-css-href')
                expect(twice.toLowerCase()).not.toContain('data-precedence')
                expect(twice.replaceAll(injectedScript, '')).toBe(once.replaceAll(injectedScript, ''))
            })
        )
    })

    it('keeps malformed trailing markup chunk-invariant', async () => {
        const input = '<p>a &lt; b</p><input required=""'
        const expected = await runWhole(createHtmlNormalizeTransform, input)
        expect(expected).toBe(input)
        expect(await runStrings(createHtmlNormalizeTransform, [...input])).toBe(expected)
        expect(
            await runChunks(createHtmlNormalizeTransform, partitionBytes(encoder.encode(input), [1, 5, 12]))
        ).toBe(expected)
    })
})
