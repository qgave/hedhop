import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** entries/ imports hedhop/* subpaths: dev aliases or package exports decide which framework build runs. */
const findPackageRoot = (start: string): string => {
    let dir = start
    while (true) {
        const pkgPath = path.join(dir, 'package.json')
        if (fs.existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { name?: string }
                if (pkg.name === 'hedhop') return dir
            } catch {
                // keep walking
            }
        }
        const parent = path.dirname(dir)
        if (parent === dir) {
            throw new Error(`[Hedhop] Could not locate the hedhop package root from ${start}`)
        }
        dir = parent
    }
}

const entriesDir = normalizePath(path.join(findPackageRoot(__dirname), 'entries'))

export const entry = (name: string): string => normalizePath(path.join(entriesDir, name))
