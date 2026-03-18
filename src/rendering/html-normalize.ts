import { DOCTYPE_HTML, DOCTYPE_PREFIX_LENGTH, startsWithDoctype } from './doctype'
import { normalizeAttributes } from './html-attributes'
import { createHeadScriptMarkup } from './head-script'
import { scanNextHtmlToken } from './html-tokenizer'
import type { HtmlToken } from './html-tokenizer'

const VOID_ELEMENTS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title'])

const TRANSPORT_ATTRIBUTES = ['data-rsc-css-href', 'data-precedence']

export interface HtmlDocumentTransformOptions {
    clientEntry: string
    nonce?: string
}

interface HtmlTransformOptions {
    ensureDoctype: boolean
    fixPreload: boolean
    stripAttributes: ReadonlySet<string>
    headScript: string
    deferHeadStylesheets: boolean
}

interface NormalizedStartTag {
    html: string
    tagName: string
    selfClosing: boolean
    rawText: boolean
}

interface NormalizeState {
    pending: string
    rawTag: string | null
    options: HtmlTransformOptions
    injectedHeadScript: boolean
    inHead: boolean
    deferredStylesheets: string[]
    outputStarted: boolean
    initialBuffer: string
}

const defaultOptions = (): HtmlTransformOptions => ({
    ensureDoctype: false,
    fixPreload: false,
    stripAttributes: new Set(),
    headScript: '',
    deferHeadStylesheets: false,
})

const REL_ATTRIBUTE_RE = /\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i

const isStylesheetLink = (tagHtml: string): boolean => {
    const match = REL_ATTRIBUTE_RE.exec(tagHtml)
    if (!match) return false
    const rel = (match[1] ?? match[2] ?? match[3] ?? '').toLowerCase().split(/\s+/)
    return rel.includes('stylesheet')
}

const normalizeStartTag = (tag: string, state: NormalizeState): NormalizedStartTag => {
    const inner = tag.slice(1, -1)
    const nameMatch = /^([A-Za-z][^\s/>]*)/.exec(inner)
    if (!nameMatch) {
        return { html: tag, tagName: '', selfClosing: false, rawText: false }
    }

    const tagName = nameMatch[1]
    let rest = inner.slice(tagName.length)
    const trimmed = rest.replace(/\s+$/, '')
    const selfClosing = trimmed.endsWith('/')
    if (selfClosing) rest = trimmed.slice(0, -1)

    const attributes = normalizeAttributes(tagName, rest, state.options)
    const lowerName = tagName.toLowerCase()
    const isVoid = VOID_ELEMENTS.has(lowerName)
    const slash = selfClosing && !isVoid ? '/' : ''
    return {
        html: `<${tagName}${attributes}${slash}>`,
        tagName,
        selfClosing,
        rawText: RAW_TEXT_ELEMENTS.has(lowerName),
    }
}

const isHeadClosingTag = (tag: string): boolean => /^<\/head\s*>$/i.test(tag)

const takeDeferredStylesheets = (state: NormalizeState): string => {
    if (state.deferredStylesheets.length === 0) return ''
    const html = state.deferredStylesheets.join('')
    state.deferredStylesheets = []
    return html
}

const processToken = (state: NormalizeState, token: HtmlToken): string => {
    if (token.kind === 'start-tag') {
        const normalized = normalizeStartTag(token.value, state)
        const lowerName = normalized.tagName.toLowerCase()
        if (lowerName === 'head') state.inHead = true
        if (
            state.options.deferHeadStylesheets &&
            state.inHead &&
            lowerName === 'link' &&
            isStylesheetLink(normalized.html)
        ) {
            state.deferredStylesheets.push(normalized.html)
            return ''
        }
        if (normalized.rawText && !normalized.selfClosing) {
            state.rawTag = lowerName
        }
        return normalized.html
    }
    if (token.kind === 'end-tag' && isHeadClosingTag(token.value)) {
        state.inHead = false
        const deferred = takeDeferredStylesheets(state)
        if (state.options.headScript && !state.injectedHeadScript) {
            state.injectedHeadScript = true
            return deferred + state.options.headScript + token.value
        }
        if (deferred) return deferred + token.value
    }
    return token.value
}

const drain = (state: NormalizeState, final: boolean): string => {
    let output = ''
    while (state.pending.length > 0) {
        const scan = scanNextHtmlToken(state.pending, state.rawTag, final)
        if (scan === null) break
        state.pending = scan.rest
        state.rawTag = scan.nextRawTag
        output += processToken(state, scan.token)
    }
    return output
}

const finalizeOutput = (state: NormalizeState, text: string, final: boolean): string => {
    if (!state.options.ensureDoctype) return text
    if (state.outputStarted) return text

    state.initialBuffer += text
    const trimmed = state.initialBuffer.trimStart()
    if (!final && trimmed.length < DOCTYPE_PREFIX_LENGTH) return ''
    state.outputStarted = true
    const prefix = startsWithDoctype(trimmed) ? '' : DOCTYPE_HTML
    const output = prefix + state.initialBuffer
    state.initialBuffer = ''
    return output
}

const createHtmlTransform = (options: HtmlTransformOptions): TransformStream<Uint8Array, Uint8Array> => {
    const decoder = new TextDecoder()
    const encoder = new TextEncoder()
    const state: NormalizeState = {
        pending: '',
        rawTag: null,
        options,
        injectedHeadScript: !options.headScript,
        inHead: false,
        deferredStylesheets: [],
        outputStarted: false,
        initialBuffer: '',
    }

    return new TransformStream({
        transform: (chunk, controller) => {
            state.pending += decoder.decode(chunk, { stream: true })
            const output = finalizeOutput(state, drain(state, false), false)
            if (output) controller.enqueue(encoder.encode(output))
        },

        flush: (controller) => {
            state.pending += decoder.decode()
            let output = drain(state, true)
            output += takeDeferredStylesheets(state)
            if (!state.injectedHeadScript) {
                state.injectedHeadScript = true
                output += state.options.headScript
            }
            const emitted = finalizeOutput(state, output, true)
            if (emitted) controller.enqueue(encoder.encode(emitted))
        },
    })
}

/** React SSR HTML: no void self-closing slashes, canonical attr casing, bare booleans; comments and script/style untouched. */
export const createHtmlNormalizeTransform = (): TransformStream<Uint8Array, Uint8Array> =>
    createHtmlTransform(defaultOptions())

/** One-pass SSR doc transform: doctype, strip RSC transport attrs, fix preloads, inject client entry, normalize HTML. */
export const createHtmlDocumentTransform = (
    documentOptions: HtmlDocumentTransformOptions
): TransformStream<Uint8Array, Uint8Array> => createHtmlTransform({
    ensureDoctype: true,
    fixPreload: true,
    stripAttributes: new Set(TRANSPORT_ATTRIBUTES),
    headScript: createHeadScriptMarkup({ src: documentOptions.clientEntry, nonce: documentOptions.nonce }),
    deferHeadStylesheets: true,
})
