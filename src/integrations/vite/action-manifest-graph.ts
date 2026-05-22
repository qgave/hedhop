import type { RscPluginManager } from '@vitejs/plugin-rsc'
import type { Rollup } from 'vite'

export type RefMap = Map<string, string>
export type ReferenceSetMap = Map<string, Set<string>>

export interface ActionManifest {
    pages: Record<string, string[]>
    layouts: Record<string, string[]>
}

export interface ReferenceCollection {
    files: RefMap
    clientRefs: ReferenceSetMap
    serverRefs: ReferenceSetMap
}

export const createReferenceCollection = (): ReferenceCollection => ({
    files: new Map(),
    clientRefs: new Map(),
    serverRefs: new Map(),
})

export const clearReferenceCollection = (collection: ReferenceCollection): void => {
    collection.files.clear()
    collection.clientRefs.clear()
    collection.serverRefs.clear()
}

/** @internal */
export const collectReachableReferences = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    roots: string[]
) => {
    const clientReferenceImportIds = new Set<string>()
    const serverReferenceIds = new Set<string>()
    const visited = new Set<string>()
    const queue = [...roots]

    for (let index = 0; index < queue.length; index++) {
        const id = queue[index]
        if (visited.has(id)) continue
        visited.add(id)

        const clientReference = manager.clientReferenceMetaMap[id]
        if (clientReference) clientReferenceImportIds.add(clientReference.importId)

        const serverReference = manager.serverReferences.metaMap.get(id)
        if (serverReference) {
            for (const exportName of serverReference.exportNames) {
                serverReferenceIds.add(`${serverReference.referenceKey}#${exportName}`)
            }
        }

        const info = context.getModuleInfo(id)
        if (info) {
            queue.push(...info.importedIds, ...info.dynamicallyImportedIds)
        }
    }

    return { clientReferenceImportIds, serverReferenceIds }
}

const collectReferenceSets = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    files: RefMap,
    clientRefs: ReferenceSetMap,
    serverRefs: ReferenceSetMap
): void => {
    for (const [ref, id] of files) {
        const { clientReferenceImportIds, serverReferenceIds } =
            collectReachableReferences(context, manager, [id])
        clientRefs.set(ref, clientReferenceImportIds)
        serverRefs.set(ref, serverReferenceIds)
    }
}

export const collectRscReferences = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    pageRefs: RefMap,
    layoutRefs: RefMap,
    pageClientRefs: ReferenceSetMap,
    pageServerRefs: ReferenceSetMap,
    layoutClientRefs: ReferenceSetMap,
    layoutServerRefs: ReferenceSetMap
): void => {
    collectReferenceSets(context, manager, pageRefs, pageClientRefs, pageServerRefs)
    collectReferenceSets(context, manager, layoutRefs, layoutClientRefs, layoutServerRefs)
}

const collectActions = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    serverRefs: Set<string> | undefined,
    clientRefs: Set<string> | undefined
): string[] => {
    const actions = new Set(serverRefs ?? [])
    if (clientRefs && clientRefs.size > 0) {
        const { serverReferenceIds } = collectReachableReferences(context, manager, [...clientRefs])
        for (const action of serverReferenceIds) actions.add(action)
    }
    return [...actions].sort()
}

const buildManifestSection = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    files: RefMap,
    clientRefs: ReferenceSetMap,
    serverRefs: ReferenceSetMap
): Record<string, string[]> => {
    const section: Record<string, string[]> = {}
    for (const [ref] of files) {
        section[ref] = collectActions(context, manager, serverRefs.get(ref), clientRefs.get(ref))
    }
    return section
}

const buildManifestFromCollections = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    pages: ReferenceCollection,
    layouts: ReferenceCollection
): ActionManifest => ({
    pages: buildManifestSection(context, manager, pages.files, pages.clientRefs, pages.serverRefs),
    layouts: buildManifestSection(context, manager, layouts.files, layouts.clientRefs, layouts.serverRefs),
})

export const buildClientManifest = (
    context: Rollup.PluginContext,
    manager: RscPluginManager,
    pageRefs: RefMap,
    layoutRefs: RefMap,
    pageClientRefs: ReferenceSetMap,
    pageServerRefs: ReferenceSetMap,
    layoutClientRefs: ReferenceSetMap,
    layoutServerRefs: ReferenceSetMap
): ActionManifest =>
    buildManifestFromCollections(
        context,
        manager,
        { files: pageRefs, clientRefs: pageClientRefs, serverRefs: pageServerRefs },
        { files: layoutRefs, clientRefs: layoutClientRefs, serverRefs: layoutServerRefs }
    )
