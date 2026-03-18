import { isWhitespace, scanNextHtmlToken } from './html-tokenizer'
import type { HtmlToken } from './html-tokenizer'

export const DOCTYPE_HTML = '<!DOCTYPE html>'
const DOCTYPE_PREFIX = '<!doctype'
export const DOCTYPE_PREFIX_LENGTH = DOCTYPE_PREFIX.length

export const startsWithDoctype = (value: string): boolean =>
    value.trimStart().toLowerCase().startsWith(DOCTYPE_PREFIX)

const DOCTYPE = new TextEncoder().encode(DOCTYPE_HTML)
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title'])

interface AttributeSpan {
    name: string
    value: string
    start: number
    end: number
}

const isIncompleteDoctypePrefix = (trimmed: string): boolean =>
    trimmed.length < DOCTYPE_PREFIX_LENGTH && DOCTYPE_PREFIX.startsWith(trimmed.toLowerCase())

const skipWhitespace = (input: string, index: number, limit: number): number => {
    let i = index
    while (i < limit && isWhitespace(input[i])) i++
    return i
}

const scanAttributeSpan = (
    input: string,
    start: number,
    limit: number
): { attr?: AttributeSpan; next: number } => {
    let i = skipWhitespace(input, start, limit)
    if (i >= limit) return { next: i }
    if (input[i] === '/') return { next: i + 1 }

    const nameStart = i
    while (i < limit && !/[\s=/>]/.test(input[i])) i++
    const name = input.slice(nameStart, i)
    if (!name) return { next: i + 1 }

    const afterName = skipWhitespace(input, i, limit)
    if (afterName >= limit || input[afterName] !== '=') {
        return { attr: { name, value: '', start: nameStart, end: i }, next: afterName }
    }

    const valueStart = skipWhitespace(input, afterName + 1, limit)
    if (valueStart >= limit) {
        return { attr: { name, value: '', start: nameStart, end: valueStart }, next: valueStart }
    }

    const firstChar = input[valueStart]
    if (firstChar === '"' || firstChar === "'") {
        const quoteEnd = input.indexOf(firstChar, valueStart + 1)
        if (quoteEnd === -1 || quoteEnd >= limit) {
            return {
                attr: { name, value: input.slice(valueStart + 1, limit), start: nameStart, end: limit },
                next: limit,
            }
        }
        return {
            attr: { name, value: input.slice(valueStart + 1, quoteEnd), start: nameStart, end: quoteEnd + 1 },
            next: quoteEnd + 1,
        }
    }

    let valueEnd = valueStart
    while (valueEnd < limit && !isWhitespace(input[valueEnd])) valueEnd++
    return {
        attr: { name, value: input.slice(valueStart, valueEnd), start: nameStart, end: valueEnd },
        next: valueEnd,
    }
}

const parseStartTagHeader = (tag: string): { name: string; innerEnd: number; selfClosing: boolean } | null => {
    const inner = tag.slice(1, -1)
    const trimmed = inner.replace(/\s+$/, '')
    const nameMatch = /^([A-Za-z][^\s/>]*)/.exec(trimmed)
    if (!nameMatch) return null
    const selfClosing = trimmed.endsWith('/')
    const innerEnd = 1 + (selfClosing ? trimmed.length - 1 : trimmed.length)
    return { name: nameMatch[1], innerEnd, selfClosing }
}

const fixPreloadTag = (tag: string): string => {
    const header = parseStartTagHeader(tag)
    if (!header || header.name.toLowerCase() !== 'link') return tag

    let relAttr: AttributeSpan | undefined
    let asAttr: AttributeSpan | undefined
    let i = 1 + header.name.length

    while (i < header.innerEnd) {
        const scan = scanAttributeSpan(tag, i, header.innerEnd)
        if (scan.attr) {
            const lower = scan.attr.name.toLowerCase()
            if (lower === 'rel' && !relAttr) relAttr = scan.attr
            else if (lower === 'as' && !asAttr) asAttr = scan.attr
        }
        if (scan.next <= i) break
        i = scan.next
    }

    if (!relAttr || !asAttr) return tag
    const relValues = relAttr.value.toLowerCase().split(/\s+/)
    if (!relValues.includes('preload')) return tag
    if (asAttr.value.toLowerCase() !== 'stylesheet') return tag
    return `${tag.slice(0, asAttr.start)}as="style"${tag.slice(asAttr.end)}`
}

const nextRawTagForStart = (tag: string): string | null => {
    const header = parseStartTagHeader(tag)
    if (!header || header.selfClosing) return null
    const lower = header.name.toLowerCase()
    return RAW_TEXT_ELEMENTS.has(lower) ? lower : null
}

const processDoctypeToken = (token: HtmlToken): { output: string; rawTag: string | null } => {
    if (token.kind !== 'start-tag') return { output: token.value, rawTag: null }
    return { output: fixPreloadTag(token.value), rawTag: nextRawTagForStart(token.value) }
}

export const createDoctypeTransform = (): TransformStream<Uint8Array, Uint8Array> => {
    let outputStarted = false
    let initialBuffer = ''
    let pending = ''
    let rawTag: string | null = null
    const dec = new TextDecoder()
    const enc = new TextEncoder()

    const drain = (final: boolean): string => {
        let output = ''
        while (pending.length > 0) {
            const scan = scanNextHtmlToken(pending, rawTag, final)
            if (scan === null) break
            pending = scan.rest
            rawTag = scan.nextRawTag
            const processed = processDoctypeToken(scan.token)
            if (processed.rawTag !== null) rawTag = processed.rawTag
            output += processed.output
        }
        return output
    }

    const finalize = (text: string, final: boolean): string => {
        if (outputStarted) return text
        initialBuffer += text
        const trimmed = initialBuffer.trimStart()
        if (!final && isIncompleteDoctypePrefix(trimmed)) return ''
        outputStarted = true
        const output = startsWithDoctype(trimmed) ? initialBuffer : DOCTYPE_HTML + initialBuffer
        initialBuffer = ''
        return output
    }

    const emit = (final: boolean, ctrl: TransformStreamDefaultController<Uint8Array>): void => {
        const out = finalize(drain(final), final)
        if (!out) return
        if (out === DOCTYPE_HTML) {
            ctrl.enqueue(DOCTYPE)
            return
        }
        ctrl.enqueue(enc.encode(out))
    }

    return new TransformStream({
        transform: (chunk, ctrl) => {
            pending += dec.decode(chunk, { stream: true })
            emit(false, ctrl)
        },
        flush: (ctrl) => {
            pending += dec.decode()
            emit(true, ctrl)
        },
    })
}
