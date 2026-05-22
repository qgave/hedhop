import fs from 'node:fs'
import path from 'node:path'
import { getPluginApi, type RscPluginManager } from '@vitejs/plugin-rsc'
import type { Plugin, Rollup } from 'vite'
import {
    buildClientManifest,
    clearReferenceCollection,
    collectRscReferences,
    createReferenceCollection,
    type ActionManifest,
    type ReferenceCollection,
} from './action-manifest-graph.ts'
import {
    classifyActionFile,
    scanActionFiles,
    type ActionManifestOptions,
} from './action-manifest-scan.ts'

const VIRTUAL_ID = 'virtual:hedhop/action-manifest'
const VIRTUAL_MODULE_ID = '\0' + VIRTUAL_ID
const MANIFEST_FILE = '__hedhop_action_manifest.js'

interface ActionManifestState {
    manager?: RscPluginManager
    root: string
    rscOutDir: string
    pages: ReferenceCollection
    layouts: ReferenceCollection
    manifest: ActionManifest
    scannedEnvironments: Set<string>
}

const createActionManifestState = (): ActionManifestState => ({
    root: process.cwd(),
    rscOutDir: 'dist/rsc',
    pages: createReferenceCollection(),
    layouts: createReferenceCollection(),
    manifest: { pages: {}, layouts: {} },
    scannedEnvironments: new Set(),
})

const resetActionRefs = (state: ActionManifestState): void => {
    clearReferenceCollection(state.pages)
    clearReferenceCollection(state.layouts)
    state.manifest = { pages: {}, layouts: {} }
    state.scannedEnvironments.clear()
}

const scanActionRefs = async (
    state: ActionManifestState,
    options: ActionManifestOptions,
    environmentName: string
): Promise<void> => {
    if (state.scannedEnvironments.has(environmentName)) return
    state.scannedEnvironments.add(environmentName)

    const scanned = await scanActionFiles(state.root, options)
    for (const [ref, id] of scanned.pages) state.pages.files.set(ref, id)
    for (const [ref, id] of scanned.layouts) state.layouts.files.set(ref, id)
}

/** @internal */
export const resolveActionManifestId = (
    source: string,
    environmentMode?: string
): string | { id: string; external: boolean } | null => {
    if (source !== VIRTUAL_ID) return null
    return environmentMode === 'build' ? { id: source, external: true } : VIRTUAL_MODULE_ID
}

/** @internal */
export const loadActionManifestModule = (id: string): string | null => {
    if (id === VIRTUAL_MODULE_ID || id === VIRTUAL_ID) return 'export default null'
    return null
}

/** @internal */
export const rewriteActionManifestChunk = (code: string, fileName: string): { code: string } | null => {
    if (!code.includes(VIRTUAL_ID)) return null
    let relativePath = path.posix.relative(path.posix.dirname(fileName), MANIFEST_FILE)
    if (!relativePath.startsWith('.')) relativePath = './' + relativePath
    return { code: code.split(VIRTUAL_ID).join(relativePath) }
}

const generateActionManifest = (context: Rollup.PluginContext, state: ActionManifestState): void => {
    const manager = state.manager
    if (!manager || manager.isScanBuild) return

    const { pages, layouts } = state
    if (context.environment.name === 'rsc') {
        collectRscReferences(
            context,
            manager,
            pages.files,
            layouts.files,
            pages.clientRefs,
            pages.serverRefs,
            layouts.clientRefs,
            layouts.serverRefs
        )
    } else if (context.environment.name === 'client') {
        state.manifest = buildClientManifest(
            context,
            manager,
            pages.files,
            layouts.files,
            pages.clientRefs,
            pages.serverRefs,
            layouts.clientRefs,
            layouts.serverRefs
        )
    }
}

const writeActionManifest = async (
    context: Rollup.PluginContext,
    state: ActionManifestState
): Promise<void> => {
    if (context.environment.name !== 'client') return
    const absoluteOutDir = path.resolve(state.root, state.rscOutDir)
    await fs.promises.mkdir(absoluteOutDir, { recursive: true })
    await fs.promises.writeFile(
        path.join(absoluteOutDir, MANIFEST_FILE),
        `export default ${JSON.stringify(state.manifest, null, 2)}\n`
    )
}

/** Action reachability: page/layout RSC -> client imports -> actions; runtime rejects actions the current page can't reach. */
export const actionManifestPlugin = (options: ActionManifestOptions = {}): Plugin => {
    const state = createActionManifestState()

    return {
        name: 'hedhop:action-manifest',
        enforce: 'pre',

        configResolved(config) {
            state.manager = getPluginApi(config)?.manager
            state.root = config.root
            state.rscOutDir = config.environments.rsc?.build.outDir ?? state.rscOutDir
        },

        async buildStart() {
            const environmentName = this.environment?.name ?? 'default'
            await scanActionRefs(state, options, environmentName)
        },

        async hotUpdate({ file }) {
            if (!classifyActionFile(file, options, state.root)) return

            const environmentName = this.environment?.name ?? 'default'
            resetActionRefs(state)
            await scanActionRefs(state, options, environmentName)
            const virtual = this.environment?.moduleGraph?.getModuleById(VIRTUAL_MODULE_ID)
            if (virtual) this.environment?.moduleGraph?.invalidateModule(virtual)
        },

        resolveId(source) {
            return resolveActionManifestId(source, this.environment?.mode)
        },

        load(id) {
            return loadActionManifestModule(id)
        },

        generateBundle() {
            generateActionManifest(this, state)
        },

        renderChunk(code, chunk) {
            return rewriteActionManifestChunk(code, chunk.fileName)
        },

        async closeBundle() {
            await writeActionManifest(this, state)
        },
    }
}
