import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeRuntimeModules } from '../../../src/integrations/adapters/runtime-copy'

const tempDirs: string[] = []

const createTempDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'hedhop-runtime-copy-'))
    tempDirs.push(dir)
    return dir
}

afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('writeRuntimeModules', () => {
    it('copies published .js runtime modules without invoking the TypeScript transform', async () => {
        const root = await createTempDir()
        const sourceDir = join(root, 'dist')
        const targetDir = join(root, 'function', 'hedhop')
        await mkdir(sourceDir, { recursive: true })
        await writeFile(join(sourceDir, 'runtime.js'), 'export const marker = "js-branch"\n')
        await writeFile(join(sourceDir, 'bridge.js'), 'export const bridge = true\n')

        await writeRuntimeModules({
            sourceDir,
            targetDir,
            modules: ['runtime', 'bridge'],
        })

        expect(await readFile(join(targetDir, 'runtime.js'), 'utf8')).toBe('export const marker = "js-branch"\n')
        expect(await readFile(join(targetDir, 'bridge.js'), 'utf8')).toBe('export const bridge = true\n')
    })

    it('transforms TypeScript runtime modules when source .js files are absent', async () => {
        const root = await createTempDir()
        const sourceDir = join(root, 'src')
        const targetDir = join(root, 'function', 'hedhop')
        await mkdir(sourceDir, { recursive: true })
        await writeFile(join(sourceDir, 'runtime.ts'), 'export const marker: string = "ts-branch"\n')

        await writeRuntimeModules({
            sourceDir,
            targetDir,
            modules: ['runtime'],
        })

        const compiled = await readFile(join(targetDir, 'runtime.js'), 'utf8')
        expect(compiled).toContain('export const marker = "ts-branch"')
        expect(compiled).not.toContain(': string')
    })
})
