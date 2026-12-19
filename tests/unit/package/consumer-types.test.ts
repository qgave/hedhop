import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const consumerRoot = path.join(packageRoot, 'tests/pack/consumer')

describe('packed consumer typecheck', () => {
    it('checks NodeNext resolution for every public subpath against the packed tarball', () => {
        const tsconfig = JSON.parse(
            fs.readFileSync(path.join(consumerRoot, 'tsconfig.nodenext.json'), 'utf8')
        ) as { compilerOptions: Record<string, unknown>; include: string[] }

        expect(tsconfig.compilerOptions.module).toBe('NodeNext')
        expect(tsconfig.compilerOptions.moduleResolution).toBe('NodeNext')
        expect(tsconfig.include).toEqual(['src/nodenext-consumer.ts'])

        const source = fs.readFileSync(
            path.join(consumerRoot, 'src/nodenext-consumer.ts'),
            'utf8'
        )
        for (const specifier of [
            'hedhop',
            'hedhop/client',
            'hedhop/server',
            'hedhop/components',
            'hedhop/data',
            'hedhop/config',
            'hedhop/api',
            'hedhop/vite',
            'hedhop/adapters/node',
            'hedhop/adapters/vercel',
            'hedhop/adapters/cloudflare',
            'hedhop/package.json',
        ]) {
            expect(source).toContain(`'${specifier}'`)
        }
        expect(source).toContain('HedhopConfigError')

        const consumerPackage = JSON.parse(
            fs.readFileSync(path.join(consumerRoot, 'package.json'), 'utf8')
        ) as { type?: string }
        expect(consumerPackage.type).toBe('module')
        expect(fs.existsSync(path.join(packageRoot, 'scripts/check-package.mjs'))).toBe(true)
    })
})
