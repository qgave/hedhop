import { isWhitespace } from './html-tokenizer'

const BOOLEAN_ATTRIBUTES = new Set([
    'allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked', 'controls', 'default', 'defer',
    'disabled', 'formnovalidate', 'hidden', 'inert', 'ismap', 'itemscope', 'loop', 'multiple', 'muted',
    'nomodule', 'novalidate', 'open', 'playsinline', 'readonly', 'required', 'reversed', 'selected', 'truespeed',
])

const ATTRIBUTE_NAMES: Record<string, string> = {
    'acceptcharset': 'accept-charset',
    'allowfullscreen': 'allowfullscreen',
    'autocapitalize': 'autocapitalize',
    'autocomplete': 'autocomplete',
    'autocorrect': 'autocorrect',
    'autofocus': 'autofocus',
    'autosave': 'autosave',
    'charset': 'charset',
    'colspan': 'colspan',
    'contenteditable': 'contenteditable',
    'crossorigin': 'crossorigin',
    'datetime': 'datetime',
    'enctype': 'enctype',
    'enterkeyhint': 'enterkeyhint',
    'formaction': 'formaction',
    'formenctype': 'formenctype',
    'formmethod': 'formmethod',
    'formnovalidate': 'formnovalidate',
    'formtarget': 'formtarget',
    'frameborder': 'frameborder',
    'fetchpriority': 'fetchpriority',
    'httpequiv': 'http-equiv',
    'inputmode': 'inputmode',
    'maxlength': 'maxlength',
    'minlength': 'minlength',
    'nomodule': 'nomodule',
    'novalidate': 'novalidate',
    'playsinline': 'playsinline',
    'readonly': 'readonly',
    'referrerpolicy': 'referrerpolicy',
    'rowspan': 'rowspan',
    'spellcheck': 'spellcheck',
    'srcset': 'srcset',
    'tabindex': 'tabindex',
    'usemap': 'usemap',
}

interface ParsedAttribute {
    name: string
    value?: string
    quote?: string
}

interface NormalizeAttributesOptions {
    fixPreload: boolean
    stripAttributes: ReadonlySet<string>
}

const skipWhitespace = (input: string, index: number): number => {
    let i = index
    while (i < input.length && isWhitespace(input[i])) i++
    return i
}

const scanQuotedAttribute = (input: string, index: number, name: string): { attribute: ParsedAttribute; next: number } => {
    const quote = input[index]
    const valueStart = index + 1
    const end = input.indexOf(quote, valueStart)
    if (end === -1) {
        return { attribute: { name, quote, value: input.slice(valueStart) }, next: input.length }
    }
    return { attribute: { name, quote, value: input.slice(valueStart, end) }, next: end + 1 }
}

const scanUnquotedAttribute = (input: string, index: number, name: string): { attribute: ParsedAttribute; next: number } => {
    let i = index
    while (i < input.length && !isWhitespace(input[i]) && input[i] !== '>') i++
    return { attribute: { name, quote: '', value: input.slice(index, i) }, next: i }
}

const scanAttribute = (input: string, start: number): { attribute?: ParsedAttribute; next: number } => {
    let i = skipWhitespace(input, start)
    if (i >= input.length) return { next: i }
    if (input[i] === '/') return { next: i + 1 }

    const nameStart = i
    while (i < input.length && !/[\s=/>]/.test(input[i])) i++
    const name = input.slice(nameStart, i)
    if (!name) return { next: i + 1 }

    i = skipWhitespace(input, i)
    if (input[i] !== '=') return { attribute: { name }, next: i }

    i = skipWhitespace(input, i + 1)
    if (input[i] === '"' || input[i] === "'") return scanQuotedAttribute(input, i, name)
    return scanUnquotedAttribute(input, i, name)
}

const parseAttributes = (input: string): ParsedAttribute[] => {
    const attributes: ParsedAttribute[] = []
    let i = 0
    while (i < input.length) {
        const scan = scanAttribute(input, i)
        if (scan.attribute) attributes.push(scan.attribute)
        if (scan.next <= i) break
        i = scan.next
    }
    return attributes
}

const formatAttribute = (attribute: ParsedAttribute, stripAttributes: ReadonlySet<string>): string => {
    const lower = attribute.name.toLowerCase()
    if (stripAttributes.has(lower)) return ''
    const name = ATTRIBUTE_NAMES[lower] ?? attribute.name
    if (attribute.value === undefined) return ` ${name}`
    if (BOOLEAN_ATTRIBUTES.has(lower) && attribute.value === '') return ` ${name}`
    if (lower === 'crossorigin' && attribute.value === '') return ` ${name}="anonymous"`
    const quote = attribute.quote || '"'
    return ` ${name}=${quote}${attribute.value}${quote}`
}

const fixPreloadAttributes = (tagName: string, attributes: ParsedAttribute[]): void => {
    if (tagName.toLowerCase() !== 'link') return
    const rel = attributes.find((attribute) => attribute.name.toLowerCase() === 'rel')
    const as = attributes.find((attribute) => attribute.name.toLowerCase() === 'as')
    if (!rel || !as) return
    const relValues = (rel.value ?? '').toLowerCase().split(/\s+/)
    if (relValues.includes('preload') && (as.value ?? '').toLowerCase() === 'stylesheet') {
        as.value = 'style'
    }
}

export const normalizeAttributes = (
    tagName: string,
    input: string,
    options: NormalizeAttributesOptions
): string => {
    const attributes = parseAttributes(input)
    if (options.fixPreload) fixPreloadAttributes(tagName, attributes)
    return attributes.map((attribute) => formatAttribute(attribute, options.stripAttributes)).join('')
}
