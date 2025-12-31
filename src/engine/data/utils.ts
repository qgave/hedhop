const MAX_DEPTH = 10

export function stableStringify(obj: unknown, depth = 0): string {
    if (depth > MAX_DEPTH) return '"[max depth]"'
    if (obj === null || typeof obj !== 'object') return JSON.stringify(obj)
    if (Array.isArray(obj)) return '[' + obj.map(v => stableStringify(v, depth + 1)).join(',') + ']'
    const keys = Object.keys(obj).sort()
    return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify((obj as Record<string, unknown>)[k], depth + 1)).join(',') + '}'
}
