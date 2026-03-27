const MAX_DEPTH = 10
const MAX_DEPTH_MARKER = 'MaxDepth'

const identities = new WeakMap<object, number>()
let nextIdentity = 1

const identityOf = (value: object): number => {
    const existing = identities.get(value)
    if (existing !== undefined) return existing
    const id = nextIdentity++
    identities.set(value, id)
    return id
}

const MAX_SYMBOL_IDS = 1024
const symbolIds = new Map<symbol, number>()
let nextSymbolId = 1

const symbolIdentity = (value: symbol): string => {
    const globalKey = Symbol.keyFor(value)
    if (globalKey !== undefined) return `SymbolKey:${JSON.stringify(globalKey)}`
    let id = symbolIds.get(value)
    if (id === undefined) {
        if (symbolIds.size >= MAX_SYMBOL_IDS) {
            const oldest = symbolIds.keys().next().value
            if (oldest !== undefined) symbolIds.delete(oldest)
        }
        id = nextSymbolId++
        symbolIds.set(value, id)
    }
    return `Symbol#${id}`
}

const serializePrimitive = (obj: unknown): string | null => {
    if (obj === null) return 'null'
    if (obj === undefined) return 'undefined'
    if (typeof obj === 'string' || typeof obj === 'boolean') return JSON.stringify(obj)
    if (typeof obj === 'number') {
        if (Number.isNaN(obj)) return 'Number:NaN'
        if (obj === Number.POSITIVE_INFINITY) return 'Number:Infinity'
        if (obj === Number.NEGATIVE_INFINITY) return 'Number:-Infinity'
        return JSON.stringify(obj)
    }
    if (typeof obj === 'bigint') return `BigInt:${obj.toString()}`
    if (typeof obj === 'function') return `Function#${identityOf(obj)}`
    if (typeof obj === 'symbol') return symbolIdentity(obj)
    return null
}

const serializeHeaders = (headers: Headers): string => {
    // header names are unique in a Headers instance, so key order is enough
    const entries = [...headers.entries()].sort(([a], [b]) => a.localeCompare(b))
    return 'Headers:' + JSON.stringify(entries)
}

const serializeFormData = (form: FormData): string => {
    const entries = [...form.entries()].map(([key, value]) =>
        typeof value === 'string'
            ? [key, value]
            : [key, { name: value.name, size: value.size, type: value.type }]
    )
    return 'FormData:' + JSON.stringify(entries)
}

const serializeKnownObject = (obj: object, depth: number): string | null => {
    if (obj instanceof Date) {
        return Number.isNaN(obj.getTime())
            ? 'Date:Invalid'
            : 'Date:' + JSON.stringify(obj.toISOString())
    }
    if (typeof Headers !== 'undefined' && obj instanceof Headers) return serializeHeaders(obj)
    if (typeof URLSearchParams !== 'undefined' && obj instanceof URLSearchParams) {
        return 'URLSearchParams:' + JSON.stringify([...obj.entries()])
    }
    if (typeof FormData !== 'undefined' && obj instanceof FormData) return serializeFormData(obj)
    if (typeof Map !== 'undefined' && obj instanceof Map) {
        return 'Map:' + serialize([...obj.entries()], depth + 1)
    }
    if (typeof Set !== 'undefined' && obj instanceof Set) {
        return 'Set:' + serialize([...obj], depth + 1)
    }
    return null
}

const serialize = (obj: unknown, depth: number): string => {
    if (depth > MAX_DEPTH) return MAX_DEPTH_MARKER
    const primitive = serializePrimitive(obj)
    if (primitive !== null) return primitive
    if (Array.isArray(obj)) {
        return '[' + obj.map(v => serialize(v, depth + 1)).join(',') + ']'
    }
    const known = serializeKnownObject(obj as object, depth)
    if (known !== null) return known

    try {
        const keys = Object.keys(obj as Record<string, unknown>).sort()
        return '{' + keys
            .map(k => JSON.stringify(k) + ':' + serialize((obj as Record<string, unknown>)[k], depth + 1))
            .join(',') + '}'
    } catch {
        return `OpaqueObject#${identityOf(obj as object)}`
    }
}

/** Stable cache keys: JSON as-is, other types prefixed to avoid collisions; depth > 10 becomes 'MaxDepth'. */
export const stableStringify = (obj: unknown, depth = 0): string => serialize(obj, depth)
