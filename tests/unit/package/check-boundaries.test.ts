import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkBoundaries } from '../../../scripts/check-boundaries.mjs'

let tempDir: string | undefined

afterEach(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
    tempDir = undefined
})

const write = (root: string, file: string, content: string): void => {
    const target = path.join(root, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
}

describe('check-boundaries script', () => {
    it('ignores commented and quoted import-like text and allows public/entry-runtime imports', async () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-boundaries-'))
        write(
            tempDir,
            'entries/client.tsx',
            [
                "// import { fake } from './commented'",
                "const sample = \"from './quoted'\"",
                "const template = `import '../templated'`",
                "import { start } from '#entry-runtime/client'",
                "import { route } from 'hedhop/api'",
                'export const ready = [start, route, sample, template]',
            ].join('\n')
        )

        await expect(checkBoundaries(tempDir as string)).resolves.toEqual([])
    })

    it('reports forbidden imports and legacy folders with the existing messages', async () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-boundaries-'))
        write(
            tempDir,
            'entries/rsc.tsx',
            [
                "import { a } from './local'",
                "import type { T } from './types.ts'",
                "export { b } from '../src/secret'",
                "import { c } from 'dist/index.js'",
                "import { d } from '#private/thing'",
                "import { e } from '#entry-runtime/rsc'",
                "import { f } from 'hedhop/server'",
                'export const used = [a, c, d, e, f]',
            ].join('\n')
        )
        write(tempDir, 'src/internal/keep.ts', 'export const legacy = true\n')

        const rel = path.relative(tempDir, path.join(tempDir, 'entries/rsc.tsx'))
        const errors = await checkBoundaries(tempDir as string)

        expect(errors).toContain(
            `${rel}: relative import "./local" (use hedhop/* or #entry-runtime/* instead)`
        )
        expect(errors).toContain(
            `${rel}: relative import "./types.ts" (use hedhop/* or #entry-runtime/* instead)`
        )
        expect(errors).toContain(
            `${rel}: relative import "../src/secret" (use hedhop/* or #entry-runtime/* instead)`
        )
        expect(errors).toContain(`${rel}: imports build output "dist/index.js"`)
        expect(errors).toContain(
            `${rel}: private import "#private/thing" is not an allowed #entry-runtime/* entrypoint`
        )
        expect(errors).toContain('src/internal/ still exists (legacy structure)')
        expect(errors.some((error) => error.includes('#entry-runtime/rsc'))).toBe(false)
        expect(errors.some((error) => error.includes('hedhop/server'))).toBe(false)
        expect(errors).toHaveLength(6)
    })
})
