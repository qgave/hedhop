import { normalizePath } from 'vite'
import { createFilter } from '@rollup/pluginutils'
import glob from 'fast-glob'
import path from 'path'

export interface MountedRoute {
    path: string
    page: string
    pattern: string
}

export interface ScannerOptions {
    extensions?: string[]
    include?: string[]
    exclude?: string[]
}

const DEFAULT_EXTS = ['.tsx', '.jsx', '.ts', '.js']
const DEFAULT_EXCLUDE = [
    '**/*.test.*',
    '**/*.spec.*',
    '**/*.d.ts',
    '**/node_modules/**',
    '**/_*',
    '**/components/**'
]

export class RouteScanner {
    private cache = new Map<string, MountedRoute[]>()
    private fileDeps = new Map<string, Set<string>>()
    private readonly root: string

    constructor(root: string, private options: ScannerOptions = {}) {
        this.root = normalizePath(path.resolve(root))
    }

    async scan(mountPath: string, fsPath: string): Promise<MountedRoute[]> {
        const absPath = normalizePath(path.resolve(this.root, fsPath))

        if (!absPath.startsWith(this.root)) {
            throw new Error(`Path traversal violation: ${absPath}`)
        }

        const cacheKey = `${mountPath}:${absPath}`
        if (this.cache.has(cacheKey)) return this.cache.get(cacheKey)!

        const exts = this.options.extensions ?? DEFAULT_EXTS
        const include = this.options.include ?? exts.map(e => `**/*${e}`)
        const exclude = this.options.exclude ?? DEFAULT_EXCLUDE
        const filter = createFilter(include, exclude)

        const files = await glob('**/*', {
            cwd: absPath,
            absolute: true,
            onlyFiles: true,
            followSymbolicLinks: false,
            ignore: ['**/node_modules/**']
        })

        const routes: MountedRoute[] = []
        const seen = new Set<string>()
        const extRe = new RegExp(`\\.(${exts.map(e => e.slice(1)).join('|')})$`)

        for (const file of files) {
            const normFile = normalizePath(file)
            if (!filter(normFile)) continue

            this.track(normFile, cacheKey)

            const relative = normFile.slice(absPath.length)
            let segment = relative.replace(extRe, '')

            if (segment.startsWith('/')) segment = segment.slice(1)
            if (segment.endsWith('/index')) segment = segment.slice(0, -6)
            if (segment === 'index') segment = ''

            const pattern = segment
                .replace(/\[\.{3}([^\]]+)\]/g, ':$1*')
                .replace(/\[([^\]]+)\]/g, ':$1')

            let joined = path.posix.join(mountPath, pattern)

            if (mountPath.startsWith('/') && !joined.startsWith('/')) {
                joined = '/' + joined
            }

            const routePath = (!joined || joined === '.') ? '/' : joined

            if (seen.has(routePath)) {
                console.warn(`Duplicate route ignored: ${routePath} -> ${normFile}`)
                continue
            }
            seen.add(routePath)

            routes.push({
                path: routePath,
                page: normFile,
                pattern: pattern || '/'
            })
        }

        this.cache.set(cacheKey, routes)
        return routes
    }

    invalidate(file: string): boolean {
        const norm = normalizePath(file)
        const keys = this.fileDeps.get(norm)

        if (!keys || keys.size === 0) return false

        for (const key of keys) this.cache.delete(key)
        this.fileDeps.delete(norm)
        return true
    }

    private track(file: string, key: string) {
        let entry = this.fileDeps.get(file)
        if (!entry) {
            entry = new Set()
            this.fileDeps.set(file, entry)
        }
        entry.add(key)
    }
}
