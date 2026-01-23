const isLineBreak = (char: string): boolean =>
    char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029'

const isQuote = (char: string): boolean => char === "'" || char === '"'

interface TriviaScan {
    pos: number
    lineBreak: boolean
}

const skipLineComment = (source: string, start: number): number => {
    let pos = start + 2
    while (pos < source.length && !isLineBreak(source[pos])) pos++
    return pos
}

const skipBlockComment = (source: string, start: number): TriviaScan => {
    let pos = start + 2
    let lineBreak = false
    while (pos < source.length) {
        const char = source[pos]
        if (char === '*' && source[pos + 1] === '/') return { pos: pos + 2, lineBreak }
        if (isLineBreak(char)) lineBreak = true
        pos++
    }
    return { pos, lineBreak }
}

const skipTrivia = (source: string, start: number): TriviaScan => {
    let pos = start
    let lineBreak = false
    while (pos < source.length) {
        const char = source[pos]
        if (/\s/.test(char)) {
            if (isLineBreak(char)) lineBreak = true
            pos++
            continue
        }
        if (char === '/' && source[pos + 1] === '/') {
            pos = skipLineComment(source, pos)
            continue
        }
        if (char === '/' && source[pos + 1] === '*') {
            const comment = skipBlockComment(source, pos)
            pos = comment.pos
            lineBreak ||= comment.lineBreak
            continue
        }
        break
    }
    return { pos, lineBreak }
}

interface StringLiteralToken {
    raw: string
    next: number
    escaped: boolean
}

const scanStringLiteral = (source: string, start: number): StringLiteralToken | null => {
    const quote = source[start]
    let pos = start + 1
    let raw = ''
    let escaped = false
    while (pos < source.length) {
        const char = source[pos]
        if (char === '\\') {
            escaped = true
            pos += source[pos + 1] === '\r' && source[pos + 2] === '\n' ? 3 : 2
            continue
        }
        if (char === quote) return { raw, next: pos + 1, escaped }
        if (isLineBreak(char)) return null
        raw += char
        pos++
    }
    return null
}

const scanDirectiveStatement = (
    source: string,
    start: number
): { raw: string; next: number; escaped: boolean } | null => {
    const literal = scanStringLiteral(source, start)
    if (!literal) return null

    const after = skipTrivia(source, literal.next)
    if (source[after.pos] === ';') {
        return { raw: literal.raw, next: after.pos + 1, escaped: literal.escaped }
    }
    if (after.pos === source.length || after.lineBreak) {
        return { raw: literal.raw, next: after.pos, escaped: literal.escaped }
    }
    return null
}

/** Detects a top-level 'use client' directive per the ECMAScript directive prologue, not a line-based regex. */
export const hasUseClientDirective = (source: string): boolean => {
    let pos = source.charCodeAt(0) === 0xFEFF ? 1 : 0
    if (source.startsWith('#!', pos)) {
        while (pos < source.length && !isLineBreak(source[pos])) pos++
    }

    for (;;) {
        pos = skipTrivia(source, pos).pos
        if (pos >= source.length || !isQuote(source[pos])) return false
        const directive = scanDirectiveStatement(source, pos)
        if (!directive) return false
        if (directive.raw === 'use client' && !directive.escaped) return true
        pos = directive.next
    }
}
