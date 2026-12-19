import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { VERSION } from '../../../src/shared/constants/index'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const pkg = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as Record<string, any>

describe('package metadata', () => {
    it('keeps package, runtime and CLI versions in sync', () => {
        expect(pkg.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
        expect(pkg.version).toBe(VERSION)
    })

    it('declares publication metadata and peer contract', () => {
        expect(pkg.author).toBeTruthy()
        expect(pkg.homepage).toBe('https://github.com/qgave/hedhop#readme')
        expect(pkg.bugs?.url).toBe('https://github.com/qgave/hedhop/issues')
        expect(pkg.repository?.url).toBe('git+https://github.com/qgave/hedhop.git')
        expect(pkg.repository?.directory).toBeUndefined()
        expect(pkg.keywords).toContain('vite-plugin')

        expect(pkg.dependencies).not.toHaveProperty('@vitejs/plugin-react')
        expect(pkg.peerDependencies['@vitejs/plugin-react']).toBeTruthy()
        expect(pkg.devDependencies['@vitejs/plugin-react']).toBeTruthy()
        expect(pkg.peerDependencies.react).toBe('~19.3.1')
        expect(pkg.peerDependencies.vite).toBe('^8.0.0')
        expect(pkg.peerDependencies['react-dom']).toBe('~19.3.1')
        expect(pkg.peerDependencies['react-server-dom-webpack']).toBe('~19.3.1')
        expect(pkg.devDependencies['react-server-dom-webpack']).toBe('19.3.1')

        expect(pkg.peerDependencies['@types/node']).toBeTruthy()
        expect(pkg.peerDependencies['@types/react']).toBeTruthy()
        expect(pkg.peerDependencies['@types/react-dom']).toBeTruthy()
        expect(pkg.peerDependenciesMeta['@types/node']?.optional).toBe(true)
        expect(pkg.peerDependenciesMeta['@types/react']?.optional).toBe(true)
        expect(pkg.peerDependenciesMeta['@types/react-dom']?.optional).toBe(true)
        expect(pkg.peerDependenciesMeta['react-server-dom-webpack']?.optional).not.toBe(true)
        expect(pkg.dependencies['@vercel/nft']).toBeTruthy()
        expect(pkg.scripts.prepack).toBeTruthy()
        expect(pkg.sideEffects).toEqual(['entries/*'])
    })

    it('publishes the ESM-only entrypoints and release files', () => {
        expect(pkg.type).toBe('module')
        expect(pkg.files).toEqual(['dist', 'entries', 'CHANGELOG.md'])
        const subpaths = [
            '.',
            './client',
            './server',
            './components',
            './vite',
            './data',
            './config',
            './api',
            './adapters/node',
            './adapters/vercel',
            './adapters/cloudflare',
            './package.json',
        ]
        expect(Object.keys(pkg.exports).sort()).toEqual([...subpaths].sort())
        for (const subpath of subpaths) {
            if (subpath === './package.json') {
                expect(pkg.exports[subpath]).toBe('./package.json')
                continue
            }
            const entry = pkg.exports[subpath] as Record<string, unknown>
            expect(entry.types).toMatch(/^\.\/dist\/.+\.d\.ts$/)
            expect(entry.import).toMatch(/^\.\/dist\/.+\.js$/)
            expect(entry.default).toBe(entry.import)
            expect(entry.types).toBe(String(entry.import).replace(/\.js$/, '.d.ts'))
        }
        expect(pkg.bin).toEqual({ hedhop: './dist/cli/index.js' })
        for (const file of ['CHANGELOG.md', 'SECURITY.md', 'docs/MIGRATION.md']) {
            expect(fs.existsSync(path.join(packageRoot, file))).toBe(true)
        }
        expect(fs.readFileSync(path.join(packageRoot, 'CHANGELOG.md'), 'utf8'))
            .toContain(`## [${pkg.version}] - `)
        expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+/)
    })

    it('keeps the packed consumer fixture package manager in sync with the root packageManager', () => {
        const consumer = JSON.parse(
            fs.readFileSync(path.join(packageRoot, 'tests/pack/consumer/package.json'), 'utf8')
        ) as { packageManager?: string }
        expect(consumer.packageManager).toBe(pkg.packageManager)
    })

    it('keeps entry-runtime helpers private behind package imports', () => {
        for (const name of ['rsc', 'ssr', 'client']) {
            const specifier = `#entry-runtime/${name}`
            const builtPath = `./dist/entry-runtime/${name}.js`
            expect(pkg.exports).not.toHaveProperty(`./entry-runtime/${name}`)
            expect(pkg.exports).not.toHaveProperty(specifier)
            expect(pkg.imports?.[specifier]).toEqual({
                types: `./dist/entry-runtime/${name}.d.ts`,
                import: builtPath,
                default: builtPath,
            })
            const entry = fs.readFileSync(path.join(packageRoot, 'entries', `${name}.tsx`), 'utf8')
            expect(entry).toContain(`from '${specifier}'`)
            const runtime = fs.readFileSync(path.join(packageRoot, 'src/entry-runtime', `${name}.ts`), 'utf8')
            expect(runtime.length).toBeGreaterThan(0)
        }
    })
})
