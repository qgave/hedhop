import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { checkDistBoundaries, resolveDistArgument } from '../../../scripts/check-dist-boundaries.mjs'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const script = path.join(packageRoot, 'scripts/check-dist-boundaries.mjs')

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

const REQUIRED_ENTRIES = [
    'index.js',
    'client.js',
    'components.js',
    'server.js',
    'vite.js',
    'data.js',
    'config.js',
    'api.js',
    'cli/index.js',
    'entry-runtime/rsc.js',
    'entry-runtime/ssr.js',
    'entry-runtime/client.js',
    'integrations/adapters/node.js',
    'integrations/adapters/vercel.js',
    'integrations/adapters/vercel-runtime.js',
    'integrations/adapters/node-bridge.js',
    'integrations/adapters/http.js',
    'integrations/adapters/cloudflare.js',
]

const createValidDist = (root: string, overrides: Record<string, string> = {}): void => {
    const files: Record<string, string> = {}
    for (const entry of REQUIRED_ENTRIES) files[entry] = 'export {};\n'
    files['index.js'] = '"use client";\nexport const Link = 1;\n'
    files['client.js'] = '"use client";\nexport const navigate = 1;\n'
    files['components.js'] = '"use client";\nexport const Link = 1;\n'
    for (const [file, content] of Object.entries({ ...files, ...overrides })) {
        write(root, file, content)
    }
}

describe('check-dist-boundaries script', () => {
    it('accepts a minimal valid dist fixture', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        createValidDist(tempDir)

        const result = checkDistBoundaries(tempDir as string)
        expect(result.distDir).toBe(path.resolve(tempDir as string))
        expect(result.jsFiles).toBe(REQUIRED_ENTRIES.length)
    })

    it('reports a missing index.js instead of silently skipping it', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        write(tempDir, 'components.js', '"use client";\nexport const Link = 1;\n')
        write(tempDir, 'client.js', '"use client";\nexport const navigate = 1;\n')

        expect(() => checkDistBoundaries(tempDir as string)).toThrow(/index\.js: missing public entry \(root entry\)/)
    })

    it('reports missing required dist entries beyond the client entries', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        write(tempDir, 'index.js', '"use client";\n')
        write(tempDir, 'components.js', '"use client";\n')
        write(tempDir, 'client.js', '"use client";\n')

        expect(() => checkDistBoundaries(tempDir as string)).toThrow(/server\.js: missing required dist entry/)
    })

    it('resolves client exports through re-exports, export *, aliases and cycles', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        createValidDist(tempDir, {
            'index.js': [
                "export { Link, Image, Island, ErrorBoundary, AsyncErrorBoundary, RouteErrorBoundary, navigate, prefetch, onNavigate, isReady, getNavigationState, onNavigationStateChange, useNavigationState } from './re-export-client.js';",
                "export { pathname as usePathname } from './alias-client.js';",
                "import { pendingImpl } from './local-alias-client.js';",
                'export { pendingImpl as usePendingNavigation };',
                "import { useParams } from './cycle-a.js';",
                'export { useParams };',
                "export * from './star-client.js';",
            ].join('\n'),
            're-export-client.js': '"use client";\nexport const Link = 1;\n',
            'alias-client.js': '"use client";\nexport const pathname = "/";\n',
            'local-alias-client.js': '"use client";\nexport const pendingImpl = 1;\n',
            'star-client.js': '"use client";\nexport const usePageView = 1;\n',
            'cycle-a.js': "export * from './cycle-b.js';\n",
            'cycle-b.js': "export * from './cycle-a.js';\nexport * from './cycle-client.js';\n",
            'cycle-client.js': '"use client";\nexport const useParams = 1;\n',
        })

        expect(() => checkDistBoundaries(tempDir as string)).not.toThrow()
    })

    it('reports cyclic client exports that never reach a use client module', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        createValidDist(tempDir, {
            'index.js': [
                "export * from './all-client.js';",
                "export { Link } from './cycle-a.js';",
            ].join('\n'),
            'all-client.js': '"use client";\n',
            'cycle-a.js': "export * from './cycle-b.js';\n",
            'cycle-b.js': "export * from './cycle-a.js';\n",
        })

        expect(() => checkDistBoundaries(tempDir as string)).toThrow(
            /index\.js: client export "Link" \(root entry\) does not resolve through a "use client" module/
        )
    })

    it('reports non-client source maps whose sourcesContent contains a use client directive', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        createValidDist(tempDir, {
            'helper.js': 'export const helper = 1;\n',
            'helper.js.map': JSON.stringify({
                version: 3,
                sources: ['helper.ts'],
                sourcesContent: ['"use client";\nexport const helper = 1;\n'],
            }),
        })

        expect(() => checkDistBoundaries(tempDir as string)).toThrow(
            /helper\.js: bundles client-marked source but is missing the "use client" directive/
        )
    })

    it('rejects declaration maps because they reference unshipped src files', () => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-dist-'))
        createValidDist(tempDir, {
            'index.d.ts.map': '{"version":3,"sources":["../src/index.ts"]}',
        })

        expect(() => checkDistBoundaries(tempDir as string)).toThrow(
            /dist ships declaration maps that reference unshipped src\/: index\.d\.ts\.map/
        )
    })

    it('resolves --dist=, --dist value, positional and default dist arguments', () => {
        expect(resolveDistArgument(['node', 'script'], 'default-dist')).toBe(path.resolve('default-dist'))
        expect(resolveDistArgument(['node', 'script', 'positional-dist'], 'default-dist')).toBe(
            path.resolve('positional-dist')
        )
        expect(resolveDistArgument(['node', 'script', '--dist=equals-dist'], 'default-dist')).toBe(
            path.resolve('equals-dist')
        )
        expect(resolveDistArgument(['node', 'script', '--dist', 'space-dist'], 'default-dist')).toBe(
            path.resolve('space-dist')
        )
    })

    it('fails clearly when --dist has no value instead of falling back to the default dist', () => {
        expect(() => resolveDistArgument(['node', 'script', '--dist'], 'default-dist')).toThrow(
            /--dist requires a directory argument/
        )
        expect(() => resolveDistArgument(['node', 'script', '--dist='], 'default-dist')).toThrow(
            /--dist requires a directory argument/
        )
        expect(() => resolveDistArgument(['node', 'script', '--dist', '--other'], 'default-dist')).toThrow(
            /--dist requires a directory argument/
        )

        const result = spawnSync(process.execPath, [script, '--dist'], {
            cwd: packageRoot,
            encoding: 'utf8',
        })
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('--dist requires a directory argument')
    })
})
