import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RscPluginManager } from '@vitejs/plugin-rsc'
import { getPluginApi } from '@vitejs/plugin-rsc'
import { normalizePath, type Plugin } from 'vite'
import { actionManifestPlugin } from '../../../src/integrations/vite/action-manifest'

vi.mock('@vitejs/plugin-rsc', () => ({
    getPluginApi: vi.fn(),
}))

const VIRTUAL_MODULE_ID = '\0virtual:hedhop/action-manifest'
const MANIFEST_FILE = '__hedhop_action_manifest.js'
const tempRoots: string[] = []

afterEach(() => {
    for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
    vi.mocked(getPluginApi).mockReset()
})

const writeProjectFile = (root: string, relative: string, content = 'export default null\n'): void => {
    const target = path.join(root, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
}

const createProject = (files: Record<string, string> = {}): string => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hedhop-action-plugin-'))
    tempRoots.push(root)
    for (const [relative, content] of Object.entries(files)) {
        writeProjectFile(root, relative, content)
    }
    return root
}

type Hook = (this: unknown, ...args: unknown[]) => unknown

const callHook = async (
    plugin: Plugin,
    name: string,
    context: unknown,
    ...args: unknown[]
): Promise<unknown> => {
    const hook = (plugin as unknown as Record<string, unknown>)[name]
    if (typeof hook !== 'function') throw new Error(`missing ${name} hook`)
    return await (hook as Hook).apply(context, args)
}

const createConfig = (root: string, rscOutDir?: string): unknown => ({
    root,
    environments:
        rscOutDir === undefined
            ? {}
            : { rsc: { build: { outDir: rscOutDir } } },
})

interface ManagerOptions {
    isScanBuild?: boolean
    clientRefs?: Record<string, string>
    serverRefs?: Record<string, { referenceKey: string; exportNames: string[] }>
}

const createManager = (options: ManagerOptions = {}): RscPluginManager =>
    ({
        isScanBuild: options.isScanBuild ?? false,
        clientReferenceMetaMap: Object.fromEntries(
            Object.entries(options.clientRefs ?? {}).map(([id, importId]) => [id, { importId }])
        ),
        serverReferences: {
            metaMap: new Map(Object.entries(options.serverRefs ?? {})),
        },
    }) as unknown as RscPluginManager

type ModuleGraph = Record<string, { imported?: string[]; dynamic?: string[] }>

const createGraphContext = (environmentName: string, graph: ModuleGraph = {}) => {
    const getModuleInfo = vi.fn((id: string) => {
        const edges = graph[id]
        if (!edges) return null
        return {
            importedIds: edges.imported ?? [],
            dynamicallyImportedIds: edges.dynamic ?? [],
        }
    })
    return {
        getModuleInfo,
        context: {
            environment: { name: environmentName },
            getModuleInfo,
        },
    }
}

const readManifest = (root: string, rscOutDir = 'dist/rsc'): unknown => {
    const raw = fs.readFileSync(path.join(root, rscOutDir, MANIFEST_FILE), 'utf8')
    return JSON.parse(raw.replace(/^export default /, ''))
}

describe('actionManifestPlugin hooks', () => {
    it('resolves root, rsc outDir and writes the client manifest with collected refs', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default function Home() { return null }\n',
            'src/layouts/app.tsx': 'export default function Layout() { return null }\n',
        })
        const homeFile = normalizePath(path.join(root, 'src/pages/home.tsx'))
        const layoutFile = normalizePath(path.join(root, 'src/layouts/app.tsx'))
        const widgetFile = normalizePath(path.join(root, 'src/components/Widget.tsx'))
        const saveFile = normalizePath(path.join(root, 'src/actions/save.ts'))
        const layoutActionFile = normalizePath(path.join(root, 'src/actions/layout.ts'))
        const manager = createManager({
            clientRefs: { [widgetFile]: '/client/Widget.js' },
            serverRefs: {
                [saveFile]: { referenceKey: 'save', exportNames: ['save'] },
                [layoutActionFile]: { referenceKey: 'layout', exportNames: ['index'] },
            },
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager } as never)

        const plugin = actionManifestPlugin()
        const config = createConfig(root)
        await callHook(plugin, 'configResolved', undefined, config)
        expect(getPluginApi).toHaveBeenCalledWith(config)

        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })

        const graph = {
            [homeFile]: { imported: [widgetFile] },
            [widgetFile]: { imported: [saveFile] },
            [layoutFile]: { imported: [layoutActionFile] },
        }
        await callHook(plugin, 'generateBundle', createGraphContext('rsc', graph).context)
        await callHook(plugin, 'generateBundle', createGraphContext('client', graph).context)

        const manifestDir = path.join(root, 'dist', 'rsc')
        expect(fs.existsSync(manifestDir)).toBe(false)

        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })

        const manifestPath = path.join(manifestDir, MANIFEST_FILE)
        expect(fs.existsSync(manifestPath)).toBe(true)
        expect(readManifest(root)).toEqual({
            pages: { 'pages/home': ['save#save'] },
            layouts: { 'layouts/app': ['layout#index'] },
        })
    })

    it('uses a configured rsc outDir, creates nested directories, and skips writes in rsc', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager: createManager() } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root, 'build/custom-rsc'))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })
        await callHook(plugin, 'generateBundle', createGraphContext('client').context)

        const manifestPath = path.join(root, 'build/custom-rsc', MANIFEST_FILE)
        await callHook(plugin, 'closeBundle', { environment: { name: 'rsc' } })
        expect(fs.existsSync(manifestPath)).toBe(false)

        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(fs.existsSync(manifestPath)).toBe(true)
        expect(readManifest(root, 'build/custom-rsc')).toEqual({
            pages: { 'pages/home': [] },
            layouts: {},
        })
        expect(fs.existsSync(path.join(root, 'dist/rsc', MANIFEST_FILE))).toBe(false)
    })

    it('scans once per environment and accumulates pages and layouts across environments', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
            'src/layouts/app.tsx': 'export default null\n',
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager: createManager() } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))

        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })
        writeProjectFile(root, 'src/pages/about.tsx')
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })

        await callHook(plugin, 'generateBundle', createGraphContext('client').context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        const afterFirstEnvironment = readManifest(root) as {
            pages: Record<string, unknown>
            layouts: Record<string, unknown>
        }
        expect(Object.keys(afterFirstEnvironment.pages)).toEqual(['pages/home'])
        expect(Object.keys(afterFirstEnvironment.layouts)).toEqual(['layouts/app'])

        await callHook(plugin, 'buildStart', { environment: { name: 'client' } })
        await callHook(plugin, 'generateBundle', createGraphContext('client').context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        const afterSecondEnvironment = readManifest(root) as {
            pages: Record<string, unknown>
            layouts: Record<string, unknown>
        }
        expect(Object.keys(afterSecondEnvironment.pages).sort()).toEqual([
            'pages/about',
            'pages/home',
        ])
        expect(Object.keys(afterSecondEnvironment.layouts)).toEqual(['layouts/app'])
    })

    it('is a no-op in generateBundle without a plugin-rsc manager', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        vi.mocked(getPluginApi).mockReturnValue(undefined)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })

        const rsc = createGraphContext('rsc')
        const client = createGraphContext('client')
        await callHook(plugin, 'generateBundle', rsc.context)
        await callHook(plugin, 'generateBundle', client.context)
        expect(rsc.getModuleInfo).not.toHaveBeenCalled()
        expect(client.getModuleInfo).not.toHaveBeenCalled()

        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({ pages: {}, layouts: {} })
    })

    it('is a no-op in generateBundle for plugin-rsc scan builds', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        vi.mocked(getPluginApi).mockReturnValue({
            manager: createManager({ isScanBuild: true }),
        } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })

        const rsc = createGraphContext('rsc')
        const client = createGraphContext('client')
        await callHook(plugin, 'generateBundle', rsc.context)
        await callHook(plugin, 'generateBundle', client.context)
        expect(rsc.getModuleInfo).not.toHaveBeenCalled()
        expect(client.getModuleInfo).not.toHaveBeenCalled()

        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({ pages: {}, layouts: {} })
    })

    it('collects rsc references in rsc and builds the manifest only for the client bundle', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        const homeFile = normalizePath(path.join(root, 'src/pages/home.tsx'))
        const widgetFile = normalizePath(path.join(root, 'src/components/Widget.tsx'))
        const saveFile = normalizePath(path.join(root, 'src/actions/save.ts'))
        const manager = createManager({
            clientRefs: { [widgetFile]: '/client/Widget.js' },
            serverRefs: { [saveFile]: { referenceKey: 'save', exportNames: ['save'] } },
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })

        const graph = {
            [homeFile]: { imported: [widgetFile] },
            [widgetFile]: { imported: [saveFile] },
        }
        await callHook(plugin, 'generateBundle', createGraphContext('rsc', graph).context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({ pages: {}, layouts: {} })

        await callHook(plugin, 'generateBundle', createGraphContext('client', graph).context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({
            pages: { 'pages/home': ['save#save'] },
            layouts: {},
        })
    })

    it('rescans page changes on hotUpdate and invalidates the virtual module', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        const homeFile = normalizePath(path.join(root, 'src/pages/home.tsx'))
        const aboutFile = normalizePath(path.join(root, 'src/pages/about.tsx'))
        const widgetFile = normalizePath(path.join(root, 'src/components/Widget.tsx'))
        const saveFile = normalizePath(path.join(root, 'src/actions/save.ts'))
        const manager = createManager({
            clientRefs: { [widgetFile]: '/client/Widget.js' },
            serverRefs: { [saveFile]: { referenceKey: 'save', exportNames: ['save'] } },
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })
        await callHook(plugin, 'generateBundle', createGraphContext('rsc', {
            [homeFile]: { imported: [widgetFile] },
            [widgetFile]: { imported: [saveFile] },
        }).context)

        writeProjectFile(root, 'src/pages/about.tsx')
        fs.rmSync(homeFile)

        const virtualModule = { id: VIRTUAL_MODULE_ID }
        const getModuleById = vi.fn((id: string) =>
            id === VIRTUAL_MODULE_ID ? virtualModule : null
        )
        const invalidateModule = vi.fn()
        await callHook(
            plugin,
            'hotUpdate',
            {
                environment: {
                    name: 'client',
                    moduleGraph: { getModuleById, invalidateModule },
                },
            },
            { file: aboutFile }
        )

        expect(getModuleById).toHaveBeenCalledWith(VIRTUAL_MODULE_ID)
        expect(invalidateModule).toHaveBeenCalledWith(virtualModule)

        await callHook(plugin, 'generateBundle', createGraphContext('client').context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({
            pages: { 'pages/about': [] },
            layouts: {},
        })
    })

    it('does nothing on hotUpdate for non-page files', async () => {
        const root = createProject({
            'src/pages/home.tsx': 'export default null\n',
        })
        const homeFile = normalizePath(path.join(root, 'src/pages/home.tsx'))
        const widgetFile = normalizePath(path.join(root, 'src/components/Widget.tsx'))
        const saveFile = normalizePath(path.join(root, 'src/actions/save.ts'))
        const manager = createManager({
            clientRefs: { [widgetFile]: '/client/Widget.js' },
            serverRefs: { [saveFile]: { referenceKey: 'save', exportNames: ['save'] } },
        })
        vi.mocked(getPluginApi).mockReturnValue({ manager } as never)

        const plugin = actionManifestPlugin()
        await callHook(plugin, 'configResolved', undefined, createConfig(root))
        await callHook(plugin, 'buildStart', { environment: { name: 'rsc' } })
        await callHook(plugin, 'generateBundle', createGraphContext('rsc', {
            [homeFile]: { imported: [widgetFile] },
            [widgetFile]: { imported: [saveFile] },
        }).context)

        writeProjectFile(root, 'src/pages/extra.tsx')
        const getModuleById = vi.fn()
        const invalidateModule = vi.fn()
        await callHook(
            plugin,
            'hotUpdate',
            {
                environment: {
                    name: 'client',
                    moduleGraph: { getModuleById, invalidateModule },
                },
            },
            { file: widgetFile }
        )

        expect(getModuleById).not.toHaveBeenCalled()
        expect(invalidateModule).not.toHaveBeenCalled()

        await callHook(plugin, 'generateBundle', createGraphContext('client').context)
        await callHook(plugin, 'closeBundle', { environment: { name: 'client' } })
        expect(readManifest(root)).toEqual({
            pages: { 'pages/home': ['save#save'] },
            layouts: {},
        })
    })
})
