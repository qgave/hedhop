export type HtmlToken =
    | { kind: 'text'; value: string }
    | { kind: 'comment'; value: string }
    | { kind: 'raw'; value: string }
    | { kind: 'start-tag'; value: string }
    | { kind: 'end-tag'; value: string }
    | { kind: 'declaration'; value: string }

interface HtmlTokenScan {
    token: HtmlToken
    rest: string
    nextRawTag: string | null
}

const isAsciiLetter = (char: string): boolean => /[A-Za-z]/.test(char)

export const isWhitespace = (char: string): boolean => /\s/.test(char)

const findTagEnd = (html: string): number => {
    let quote: string | null = null
    for (let i = 1; i < html.length; i++) {
        const char = html[i]
        if (quote) {
            if (char === quote) quote = null
        } else if (char === '"' || char === "'") {
            quote = char
        } else if (char === '>') {
            return i
        }
    }
    return -1
}

const findRawClose = (text: string, tagName: string): number => {
    const lower = text.toLowerCase()
    const needle = `</${tagName}`
    let from = 0
    while (true) {
        const index = lower.indexOf(needle, from)
        if (index === -1) return -1
        const next = lower[index + needle.length]
        if (next === undefined) return -1
        if (next === '>' || isWhitespace(next)) return index
        from = index + needle.length
    }
}

const scanRawToken = (pending: string, rawTag: string, final: boolean): HtmlTokenScan | null => {
    const closeIndex = findRawClose(pending, rawTag)
    if (closeIndex !== -1) {
        return {
            token: { kind: 'raw', value: pending.slice(0, closeIndex) },
            rest: pending.slice(closeIndex),
            nextRawTag: null,
        }
    }
    if (final) {
        return { token: { kind: 'raw', value: pending }, rest: '', nextRawTag: null }
    }
    const hold = rawTag.length + 2
    if (pending.length <= hold) return null
    const emitLength = pending.length - hold
    return {
        token: { kind: 'raw', value: pending.slice(0, emitLength) },
        rest: pending.slice(emitLength),
        nextRawTag: rawTag,
    }
}

const scanCommentToken = (pending: string, final: boolean): HtmlTokenScan | null => {
    const end = pending.indexOf('-->', 4)
    if (end === -1) {
        if (!final) return null
        return { token: { kind: 'comment', value: pending }, rest: '', nextRawTag: null }
    }
    return {
        token: { kind: 'comment', value: pending.slice(0, end + 3) },
        rest: pending.slice(end + 3),
        nextRawTag: null,
    }
}

const scanMarkupToken = (
    pending: string,
    kind: 'end-tag' | 'declaration',
    final: boolean
): HtmlTokenScan | null => {
    const end = pending.indexOf('>')
    if (end === -1) {
        if (!final) return null
        return { token: { kind, value: pending }, rest: '', nextRawTag: null }
    }
    return {
        token: { kind, value: pending.slice(0, end + 1) },
        rest: pending.slice(end + 1),
        nextRawTag: null,
    }
}

const scanStartTagToken = (pending: string, final: boolean): HtmlTokenScan | null => {
    const end = findTagEnd(pending)
    if (end === -1) {
        if (!final) return null
        return { token: { kind: 'text', value: pending }, rest: '', nextRawTag: null }
    }
    return {
        token: { kind: 'start-tag', value: pending.slice(0, end + 1) },
        rest: pending.slice(end + 1),
        nextRawTag: null,
    }
}

/** Next HTML token from the pending buffer, or null if more input is needed; the caller drives raw-text state via rawTag. */
export const scanNextHtmlToken = (
    pending: string,
    rawTag: string | null,
    final: boolean
): HtmlTokenScan | null => {
    if (pending.length === 0) return null
    if (rawTag !== null) return scanRawToken(pending, rawTag, final)

    const lt = pending.indexOf('<')
    if (lt === -1) {
        return { token: { kind: 'text', value: pending }, rest: '', nextRawTag: null }
    }
    if (lt > 0) {
        return {
            token: { kind: 'text', value: pending.slice(0, lt) },
            rest: pending.slice(lt),
            nextRawTag: null,
        }
    }
    if (pending.startsWith('<!--')) return scanCommentToken(pending, final)
    if (pending.startsWith('</')) return scanMarkupToken(pending, 'end-tag', final)
    if (pending.startsWith('<!')) return scanMarkupToken(pending, 'declaration', final)
    if (pending.length === 1) {
        if (!final) return null
        return { token: { kind: 'text', value: pending }, rest: '', nextRawTag: null }
    }
    if (!isAsciiLetter(pending[1])) {
        return { token: { kind: 'text', value: '<' }, rest: pending.slice(1), nextRawTag: null }
    }
    return scanStartTagToken(pending, final)
}
