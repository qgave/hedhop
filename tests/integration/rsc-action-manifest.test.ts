import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RscPluginManager } from '@vitejs/plugin-rsc'
import type { Rollup } from 'vite'
import {
    buildClientManifest,
    collectRscReferences,
} from '../../src/integrations/vite/action-manifest-graph'
import { classifyActionFile } from '../../src/integrations/vite/action-manifest-scan'

const createContext = (graph: Record<string, string[]>) => {
    const modules = new Map<string, { importedIds: string[]; dynamicallyImportedIds: string[] }>()
    for (const [id, imports] of Object.entries(graph)) {
        modules.set(id, { importedIds: imports, dynamicallyImportedIds: [] })
    }
    return {
        getModuleInfo: (id: string) => modules.get(id) ?? null,
    } as unknown as Rollup.PluginContext
}

const createManager = (
    clientRefs: Record<string, string>,
    serverRefs: Record<string, { referenceKey: string; exportNames: string[] }>
): RscPluginManager => ({
    clientReferenceMetaMap: Object.fromEntries(
        Object.entries(clientRefs).map(([id, importId]) => [id, { importId }])
    ),
    serverReferences: {
        metaMap: new Map(Object.entries(serverRefs)),
    },
} as unknown as RscPluginManager)

describe('action manifest reachability', () => {
    it('collects actions reached through layout client components', () => {
        const layoutModule = '/project/src/layouts/app.tsx'
        const widget = '/project/src/components/Widget.tsx'
        const action = '/project/src/actions/layout-action.ts'
        const pageModule = '/project/src/pages/home.tsx'
        const pageAction = '/project/src/actions/page-action.ts'
        const graph: Record<string, string[]> = {
            [layoutModule]: [widget],
            [pageModule]: [pageAction],
            [widget]: [action],
        }
        const manager = createManager(
            { [widget]: widget },
            {
                [action]: { referenceKey: 'layout-action-ref', exportNames: ['layoutAction'] },
                [pageAction]: { referenceKey: 'page-action-ref', exportNames: ['pageAction'] },
            }
        )
        const context = createContext(graph)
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

        expect(layoutClientRefs.get('layouts/app')).toEqual(new Set([widget]))
        const manifest = buildClientManifest(
            context,
            manager,
            pageRefs,
            layoutRefs,
            pageClientRefs,
            pageServerRefs,
            layoutClientRefs,
            layoutServerRefs
        )
        expect(manifest.pages).toEqual({ 'pages/home': ['page-action-ref#pageAction'] })
        expect(manifest.layouts).toEqual({ 'layouts/app': ['layout-action-ref#layoutAction'] })
    })

    it('classifies a custom pagesDir and non-tsx extensions relative to src', () => {
        const root = path.resolve(path.sep, 'project')
        const options = { pagesDir: 'src/views' }

        expect(classifyActionFile(path.join(root, 'src/views/home.ts'), options, root)).toEqual({
            kind: 'page',
            ref: 'views/home',
        })
        expect(classifyActionFile(path.join(root, 'src/views/deep/index.jsx'), options, root)).toEqual({
            kind: 'page',
            ref: 'views/deep/index',
        })
        expect(classifyActionFile(path.join(root, 'src/layouts/app.js'), options, root)).toEqual({
            kind: 'layout',
            ref: 'layouts/app',
        })
        expect(classifyActionFile(path.join(root, 'src/shells/app.js'), options, root)).toBeNull()
        expect(classifyActionFile(path.join(root, 'src/pages/home.tsx'), options, root)).toBeNull()
        expect(classifyActionFile(path.join(root, 'src/views/styles.css'), options, root)).toBeNull()
    })
})
