import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RscPluginManager } from '@vitejs/plugin-rsc'
import { normalizePath, type Rollup } from 'vite'
import {
    loadActionManifestModule,
    resolveActionManifestId,
    rewriteActionManifestChunk,
} from '../../../src/integrations/vite/action-manifest'
import {
    buildClientManifest,
    collectReachableReferences,
    collectRscReferences,
} from '../../../src/integrations/vite/action-manifest-graph'
import {
    classifyActionFile,
    scanActionFiles,
    toScanGlobDir,
} from '../../../src/integrations/vite/action-manifest-scan'

const createContext = (
    graph: Record<string, { imported?: string[]; dynamic?: string[] }>
) => {
    const modules = new Map(
        Object.entries(graph).map(([id, edges]) => [
            id,
            {
                importedIds: edges.imported ?? [],
                dynamicallyImportedIds: edges.dynamic ?? [],
            },
        ])
    )
    return {
        getModuleInfo: (id: string) => modules.get(id) ?? null,
    } as unknown as Rollup.PluginContext
}

const createManager = (
    clientRefs: Record<string, string>,
    serverRefs: Record<string, { referenceKey: string; exportNames: string[] }>
): RscPluginManager =>
    ({
        clientReferenceMetaMap: Object.fromEntries(
            Object.entries(clientRefs).map(([id, importId]) => [id, { importId }])
        ),
        serverReferences: {
            metaMap: new Map(Object.entries(serverRefs)),
        },
    }) as unknown as RscPluginManager

const projectRoot = path.resolve(path.sep, 'project')
const projectPath = (...segments: string[]): string => path.join(projectRoot, ...segments)

describe('classifyActionFile', () => {
    it('classifies files under default pages and layouts directories relative to src', () => {
        expect(classifyActionFile(projectPath('src/pages/index.tsx'), {}, projectRoot)).toEqual({
            kind: 'page',
            ref: 'pages/index',
        })
        expect(classifyActionFile(projectPath('src/pages/blog/[slug].js'), {}, projectRoot)).toEqual({
            kind: 'page',
            ref: 'pages/blog/[slug]',
        })
        expect(classifyActionFile(projectPath('src/layouts/app.tsx'), {}, projectRoot)).toEqual({
            kind: 'layout',
            ref: 'layouts/app',
        })
    })

    it('handles a custom pagesDir, layouts under src, and extension boundaries', () => {
        const options = { pagesDir: 'views' }

        expect(classifyActionFile(projectPath('views/home.ts'), options, projectRoot)).toEqual({
            kind: 'page',
            ref: 'views/home',
        })
        expect(classifyActionFile(projectPath('src/layouts/app.tsx'), options, projectRoot)).toEqual({
            kind: 'layout',
            ref: 'layouts/app',
        })
        expect(classifyActionFile(projectPath('shells/deep/app.jsx'), options, projectRoot)).toBeNull()
        expect(classifyActionFile(projectPath('src/pages/home.tsx'), options, projectRoot)).toBeNull()
        expect(classifyActionFile(projectPath('src/pages2/home.tsx'), {}, projectRoot)).toBeNull()
        expect(classifyActionFile(projectPath('src/pages/home.mts'), {}, projectRoot)).toBeNull()
        expect(classifyActionFile(projectPath('src/pages/home.tsx.bak'), {}, projectRoot)).toBeNull()
    })

    it('normalizes glob directories relative to root when possible', () => {
        const outsideRoot = path.resolve(path.sep, 'shared/pages')
        expect(toScanGlobDir(projectRoot, 'src/pages')).toBe('src/pages')
        expect(toScanGlobDir(projectRoot, projectPath('src/pages'))).toBe('src/pages')
        expect(toScanGlobDir(projectRoot, outsideRoot)).toBe(normalizePath(outsideRoot))
    })
})

describe('scanActionFiles', () => {
    it('scans default layouts and a custom pagesDir while skipping non-module files', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-action-scan-'))
        try {
            const write = (file: string) => {
                const target = path.join(root, file)
                fs.mkdirSync(path.dirname(target), { recursive: true })
                fs.writeFileSync(target, 'export default null\n')
            }
            write('src/pages/home.tsx')
            write('src/pages/deep/index.js')
            write('src/pages/styles.css')
            write('src/layouts/app.tsx')
            write('views/home.ts')
            write('shells/app.js')

            const defaults = await scanActionFiles(root, {})
            expect([...defaults.pages.keys()].sort()).toEqual(['pages/deep/index', 'pages/home'])
            expect([...defaults.layouts.keys()]).toEqual(['layouts/app'])
            expect(defaults.pages.get('pages/home')).toBe(
                normalizePath(path.join(root, 'src/pages/home.tsx'))
            )

            const custom = await scanActionFiles(root, { pagesDir: 'views' })
            expect([...custom.pages.keys()]).toEqual(['views/home'])
            expect([...custom.layouts.keys()]).toEqual(['layouts/app'])
        } finally {
            fs.rmSync(root, { recursive: true, force: true })
        }
    })
})

describe('action manifest reachability and manifest building', () => {
    it('walks static and dynamic imports once and collects all reference exports', () => {
        const page = '/project/src/pages/home.tsx'
        const widget = '/project/src/components/Widget.tsx'
        const action = '/project/src/actions/save.ts'
        const manager = createManager(
            { [widget]: '/project/src/components/Widget.client.js' },
            { [action]: { referenceKey: 'save-ref', exportNames: ['save', 'remove'] } }
        )
        const context = createContext({
            [page]: { dynamic: [widget] },
            [widget]: { imported: [action, page] },
            [action]: { imported: [widget] },
        })

        const reached = collectReachableReferences(context, manager, [page])

        expect(reached.clientReferenceImportIds).toEqual(
            new Set(['/project/src/components/Widget.client.js'])
        )
        expect(reached.serverReferenceIds).toEqual(new Set(['save-ref#save', 'save-ref#remove']))
    })

    it('collects page and layout reference sets separately', () => {
        const pageModule = '/project/src/pages/home.tsx'
        const layoutModule = '/project/src/layouts/app.tsx'
        const pageWidget = '/project/src/components/PageWidget.tsx'
        const layoutWidget = '/project/src/components/LayoutWidget.tsx'
        const pageAction = '/project/src/actions/page.ts'
        const layoutAction = '/project/src/actions/layout.ts'
        const manager = createManager(
            {
                [pageWidget]: '/client/PageWidget.js',
                [layoutWidget]: '/client/LayoutWidget.js',
            },
            {
                [pageAction]: { referenceKey: 'page-ref', exportNames: ['go'] },
                [layoutAction]: { referenceKey: 'layout-ref', exportNames: ['index'] },
            }
        )
        const context = createContext({
            [pageModule]: { imported: [pageWidget] },
            [layoutModule]: { imported: [layoutWidget] },
            [pageWidget]: { imported: [pageAction] },
            [layoutWidget]: { imported: [layoutAction] },
        })
        const pageRefs = new Map([['pages/home', pageModule]])
        const layoutRefs = new Map([['layouts/app', layoutModule]])
        const pageClientRefs = new Map<string, Set<string>>()
        const pageServerRefs = new Map<string, Set<string>>()
        const layoutClientRefs = new Map<string, Set<string>>()
        const layoutServerRefs = new Map<string, Set<string>>()

        collectRscReferences(
            context,
            manager,
            pageRefs,
            layoutRefs,
            pageClientRefs,
            pageServerRefs,
            layoutClientRefs,
            layoutServerRefs
        )

        expect(pageClientRefs.get('pages/home')).toEqual(new Set(['/client/PageWidget.js']))
        expect(pageServerRefs.get('pages/home')).toEqual(new Set(['page-ref#go']))
        expect(layoutClientRefs.get('layouts/app')).toEqual(new Set(['/client/LayoutWidget.js']))
        expect(layoutServerRefs.get('layouts/app')).toEqual(new Set(['layout-ref#index']))
    })

    it('merges direct server refs with actions reached from client refs, sorted and deduped', () => {
        const context = createContext({
            '/client/Widget.tsx': {
                imported: ['/actions/shared.ts', '/actions/client.ts'],
            },
        })
        const manager = createManager(
            {},
            {
                '/actions/shared.ts': { referenceKey: 'shared', exportNames: ['run'] },
                '/actions/client.ts': { referenceKey: 'client', exportNames: ['z', 'a'] },
            }
        )
        const pageRefs = new Map([
            ['pages/b', '/pages/b.tsx'],
            ['pages/a', '/pages/a.tsx'],
        ])
        const layoutRefs = new Map([['layouts/app', '/layouts/app.tsx']])
        const pageClientRefs = new Map([['pages/b', new Set(['/client/Widget.tsx'])]])
        const pageServerRefs = new Map([
            ['pages/b', new Set(['direct#keep', 'shared#run'])],
        ])

        const manifest = buildClientManifest(
            context,
            manager,
            pageRefs,
            layoutRefs,
            pageClientRefs,
            pageServerRefs,
            new Map(),
            new Map()
        )

        expect(manifest.pages).toEqual({
            'pages/b': ['client#a', 'client#z', 'direct#keep', 'shared#run'],
            'pages/a': [],
        })
        expect(Object.keys(manifest.pages)).toEqual(['pages/b', 'pages/a'])
        expect(manifest.layouts).toEqual({ 'layouts/app': [] })
    })
})

describe('virtual action manifest module helpers', () => {
    it('resolves the virtual id as external in builds and as a null module in dev', () => {
        expect(resolveActionManifestId('virtual:hedhop/action-manifest', 'build')).toEqual({
            id: 'virtual:hedhop/action-manifest',
            external: true,
        })
        expect(resolveActionManifestId('virtual:hedhop/action-manifest', 'dev')).toBe(
            '\0virtual:hedhop/action-manifest'
        )
        expect(resolveActionManifestId('virtual:hedhop/action-manifest')).toBe(
            '\0virtual:hedhop/action-manifest'
        )
        expect(resolveActionManifestId('other', 'build')).toBeNull()
    })

    it('loads a null default export for both plain and resolved virtual ids', () => {
        expect(loadActionManifestModule('virtual:hedhop/action-manifest')).toBe(
            'export default null'
        )
        expect(loadActionManifestModule('\0virtual:hedhop/action-manifest')).toBe(
            'export default null'
        )
        expect(loadActionManifestModule('/virtual:hedhop/action-manifest')).toBeNull()
    })

    it('rewrites chunk references relative to the emitted manifest file', () => {
        const virtual = 'virtual:hedhop/action-manifest'
        expect(
            rewriteActionManifestChunk(
                `import a from '${virtual}'; import b from '${virtual}'`,
                'assets/page.js'
            )
        ).toEqual({
            code: `import a from '../__hedhop_action_manifest.js'; import b from '../__hedhop_action_manifest.js'`,
        })
        expect(rewriteActionManifestChunk(`import a from '${virtual}'`, 'page.js')).toEqual({
            code: `import a from './__hedhop_action_manifest.js'`,
        })
        expect(rewriteActionManifestChunk('export default 1', 'page.js')).toBeNull()
    })
})
