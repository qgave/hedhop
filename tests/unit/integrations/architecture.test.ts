import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const depcruise = path.resolve(packageRoot, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs')
const config = path.resolve(packageRoot, '.dependency-cruiser.cjs')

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

describe('architecture rules', () => {
    it('reports each forbidden dependency boundary', { timeout: 30_000 }, () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-arch-'))
        write(tempDir, 'tsconfig.json', JSON.stringify({
            compilerOptions: { allowJs: true, module: 'ESNext', moduleResolution: 'bundler' },
            include: ['src', 'entries'],
        }))
        write(tempDir, 'src/a.ts', 'import { b } from "./b"\nexport const a = b\n')
        write(tempDir, 'src/b.ts', 'import { a } from "./a"\nexport const b = a\n')
        write(tempDir, 'src/router/bad.ts', [
            'import fs from "node:fs"',
            'import { internal } from "../internal"',
            'import { vite } from "../integrations/vite"',
            'export const bad = [fs, internal, vite]',
        ].join('\n'))
        write(tempDir, 'src/internal.ts', 'import { pub } from "./public/api"\nexport const internal = pub\n')
        write(tempDir, 'src/public/api.ts', 'import { b } from "../b"\nexport const pub = b\n')
        write(tempDir, 'src/integrations/vite.ts', 'export const vite = 1\n')
        write(tempDir, 'entries/rsc.ts', 'import { internal } from "../src/internal"\nexport default internal\n')

        const result = spawnSync(
            process.execPath,
            [depcruise, 'src', 'entries', '--config', config, '--output-type', 'json'],
            {
                cwd: tempDir,
                encoding: 'utf8',
                timeout: 20_000,
            }
        )
        expect(result.error).toBeUndefined()
        expect(result.status).toBe(0)
        const report = JSON.parse(result.stdout) as {
            summary: {
                violations: Array<{
                    rule: { name: string }
                    from?: string
                    to?: string
                }>
            }
        }
        expect(Array.isArray(report.summary.violations)).toBe(true)
        for (const violation of report.summary.violations) {
            expect(typeof violation.rule.name).toBe('string')
            expect(violation.from).toEqual(expect.any(String))
            expect(violation.to).toEqual(expect.any(String))
        }
        const rules = new Set(report.summary.violations.map((violation) => violation.rule.name))

        expect(rules).toEqual(new Set([
            'no-circular',
            'entries-public-only',
            'public-barrels-not-imported-internally',
            'core-not-to-integrations',
            'runtime-portable-no-node',
        ]))
    })
})
