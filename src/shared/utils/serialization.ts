export function serializeProps(props: Record<string, unknown> | undefined): string | undefined {
    if (!props || Object.keys(props).length === 0) return undefined
    const safe: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(props)) {
        if (typeof v === 'function' || typeof v === 'symbol') continue
        safe[k] = v
    }
    try {
        return btoa(encodeURIComponent(JSON.stringify(safe)))
    } catch {
        return undefined
    }
}

export function deserializeProps(encoded: string): Record<string, unknown> {
    if (!encoded) return {}
    try {
        return JSON.parse(decodeURIComponent(atob(encoded)))
    } catch {
        return {}
    }
}
