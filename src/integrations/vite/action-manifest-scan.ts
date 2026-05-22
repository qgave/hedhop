import path from 'node:path'
import glob from 'fast-glob'
import { normalizePath } from 'vite'
import type { RefMap } from './action-manifest-graph.ts'

export interface ActionManifestOptions {
    pagesDir?: string
}

interface ScannedActionFiles {
    pages: RefMap
    layouts: RefMap
}

const MODULE_EXT_RE = /\.(tsx|ts|jsx|js)$/

/** @internal */
export const toScanGlobDir = (root: string, dir: string): string => {
    const absolute = path.resolve(root, dir)
    const relative = path.relative(root, absolute)
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) return normalizePath(relative)
    return normalizePath(absolute)
}

const refForFile = (file: string, root: string): string => {
    const normalized = normalizePath(file)
    const srcRoot = normalizePath(path.join(root, 'src'))
    if (normalized.startsWith(srcRoot + '/')) {
        return normalized.slice(srcRoot.length + 1).replace(MODULE_EXT_RE, '')
    }
    return normalizePath(path.relative(root, normalized)).replace(MODULE_EXT_RE, '')
}

export const classifyActionFile = (
    file: string,
    options: ActionManifestOptions,
    root: string
): { kind: 'page' | 'layout'; ref: string } | null => {
    const normalized = normalizePath(file)
    if (!MODULE_EXT_RE.test(normalized)) return null
    const pagesRoot = normalizePath(path.resolve(root, options.pagesDir ?? 'src/pages'))
    const layoutsRoot = normalizePath(path.resolve(root, 'src/layouts'))
    if (normalized.startsWith(pagesRoot + '/')) {
        return { kind: 'page', ref: refForFile(normalized, root) }
    }
    if (normalized.startsWith(layoutsRoot + '/')) {
        return { kind: 'layout', ref: refForFile(normalized, root) }
    }
    return null
}

export const scanActionFiles = async (
    root: string,
    options: ActionManifestOptions
): Promise<ScannedActionFiles> => {
    const pages: RefMap = new Map()
    const layouts: RefMap = new Map()
    const pagesGlob = toScanGlobDir(root, options.pagesDir ?? 'src/pages')
    const layoutsGlob = toScanGlobDir(root, 'src/layouts')
    const files = await glob(
        [`${pagesGlob}/**/*.{ts,tsx,js,jsx}`, `${layoutsGlob}/**/*.{ts,tsx,js,jsx}`],
        { cwd: root, absolute: true, onlyFiles: true }
    )

    for (const file of files) {
        const normalized = normalizePath(file)
        const classified = classifyActionFile(normalized, options, root)
        if (!classified) continue
        if (classified.kind === 'page') pages.set(classified.ref, normalized)
        else layouts.set(classified.ref, normalized)
    }
    return { pages, layouts }
}
