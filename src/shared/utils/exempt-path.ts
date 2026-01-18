export type CompiledExemptPath = {
    kind: 'exact' | 'prefix'
    path: string
}

const INVALID_PATH_CHARS = /[\s\u0000-\u001f\u007f\\?#]/

const normalizePath = (value: string): string =>
    value.length > 1 ? value.replace(/\/+$/, '') || '/' : value

export const compileExemptPath = (value: string): CompiledExemptPath | null => {
    if (!value.startsWith('/') || value.includes('//') || INVALID_PATH_CHARS.test(value)) return null
    const wildcard = value.endsWith('/*')
    const rawBase = wildcard ? value.slice(0, -2) : value
    if (rawBase.split('/').some((segment) => segment === '.' || segment === '..')) return null
    if (wildcard && rawBase === '') return { kind: 'prefix', path: '/' }
    const normalized = normalizePath(rawBase || '/')
    return wildcard
        ? { kind: 'prefix', path: normalized }
        : { kind: 'exact', path: normalized }
}

export const matchesCompiledExemptPath = (
    pathname: string,
    compiled: CompiledExemptPath
): boolean => {
    const cleanPathname = pathname.replace(/\/+$/, '') || '/'
    const candidates = [pathname, cleanPathname]
    if (cleanPathname.endsWith('.rsc')) {
        const withoutRsc = cleanPathname.slice(0, -4) || '/'
        candidates.push(withoutRsc)
    }
    if (compiled.kind === 'exact') {
        return candidates.some((candidate) => candidate === compiled.path)
    }
    if (compiled.path === '/') return true
    return candidates.some((candidate) =>
        candidate === compiled.path || candidate.startsWith(`${compiled.path}/`)
    )
}
