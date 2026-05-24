import { isPayloadTooLargeError } from '../../shared/utils/http-errors'
import type { PageMetadata, PageModule } from '../../types'
import type {
    ModuleLoaderMap,
    RequestPathOptions,
    RequestRouteInfo,
} from './types'

const MODULE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const
const MODULE_EXTENSION_RE = /\.(tsx|ts|jsx|js)$/
const MAX_PROGRESSIVE_FORM_BYTES = 1024 * 1024

export type ModuleLoaderMaps = {
    pages: ModuleLoaderMap
    layouts: ModuleLoaderMap
    components: ModuleLoaderMap
}

/** @internal */
export const normalizeRequestPath = (pathname: string, options: RequestPathOptions): string => {
    const { base, trailingSlash } = options
    let path = pathname

    if (base !== '/' && (path === base || path.startsWith(`${base}/`))) {
        path = path.slice(base.length) || '/'
    }

    if (trailingSlash === 'preserve') return path || '/'
    if (trailingSlash === true || trailingSlash === 'add') {
        return path === '/' ? '/' : path.replace(/\/+$/, '') + '/'
    }
    return path.replace(/\/+$/, '') || '/'
}

const createPayloadTooLargeError = (): Error => {
    const error = new Error('Payload Too Large')
    error.name = 'PayloadTooLargeError'
    return error
}

const readLimitedBody = async (stream: ReadableStream<Uint8Array>): Promise<ArrayBuffer> => {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > MAX_PROGRESSIVE_FORM_BYTES) {
                // cancelling one side of a tee'd body stays pending until the other side ends, so don't await it here
                void reader.cancel().catch(() => {})
                throw createPayloadTooLargeError()
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const body = new ArrayBuffer(total)
    const bytes = new Uint8Array(body)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return body
}

export const detectProgressiveForm = async (
    request: Request,
    isRscRequest: boolean
): Promise<FormData | undefined> => {
    const contentType = request.headers.get('content-type') ?? ''
    const isFormPost = request.method === 'POST' && (
        contentType.startsWith('multipart/form-data') ||
        contentType.startsWith('application/x-www-form-urlencoded')
    )
    if (isRscRequest || !isFormPost) return undefined

    const declaredLength = request.headers.get('content-length')
    if (declaredLength !== null) {
        const length = Number(declaredLength)
        if (Number.isFinite(length) && length > MAX_PROGRESSIVE_FORM_BYTES) {
            throw createPayloadTooLargeError()
        }
    }

    try {
        const clone = request.clone()
        if (!clone.body) return undefined
        const bytes = await readLimitedBody(clone.body)
        const candidate = await new Response(bytes, {
            headers: { 'content-type': contentType },
        }).formData()
        return [...candidate.keys()].some((key) => key.startsWith('$ACTION_')) ? candidate : undefined
    } catch (error) {
        if (isPayloadTooLargeError(error)) throw error
        return undefined
    }
}

export const parseRequest = async (
    request: Request,
    options: RequestPathOptions
): Promise<RequestRouteInfo> => {
    const url = new URL(request.url)
    let pathname = url.pathname
    const isRscRequest = pathname.endsWith('.rsc')
    if (isRscRequest) pathname = pathname.slice(0, -4) || '/'
    pathname = normalizeRequestPath(pathname, options)

    const actionId = isRscRequest ? request.headers.get('x-rsc-action') ?? undefined : undefined
    return { url, pathname, isRscRequest, actionId }
}

/** @internal */
export const loadPageModule = async (
    moduleRef: string,
    maps: ModuleLoaderMaps
): Promise<PageModule> => {
    // refs are relative to the app's src/ dir, e.g. 'pages/home'
    const clean = moduleRef.replace(/^@\//, '').replace(/^\/+/, '').replace(/^src\//, '')
    const candidates: string[] = []
    if (MODULE_EXTENSION_RE.test(clean)) {
        candidates.push(`/src/${clean}`)
    } else {
        for (const ext of MODULE_EXTENSIONS) candidates.push(`/src/${clean}${ext}`)
        // dir refs resolve to their index module, same as mounts
        for (const ext of MODULE_EXTENSIONS) candidates.push(`/src/${clean}/index${ext}`)
    }
    const actualPath = candidates.find((candidate) =>
        maps.pages[candidate] || maps.layouts[candidate] || maps.components[candidate]
    )
    if (!actualPath) {
        throw new Error(`[Hedhop] Module not found: ${moduleRef} (resolved to ${candidates[0] ?? '/src/' + clean})`)
    }

    const loader = maps.pages[actualPath] || maps.layouts[actualPath] || maps.components[actualPath]
    return await loader()
}

export const createPageModuleLoader = (maps: ModuleLoaderMaps) =>
    (moduleRef: string): Promise<PageModule> => loadPageModule(moduleRef, maps)

/** @internal */
export const encodeHeaderJson = (value: unknown): string => encodeURIComponent(JSON.stringify(value))

export const setMetadataHeader = (headers: Headers, metadata: PageMetadata | undefined): void => {
    if (metadata) headers.set('X-Hedhop-Meta', encodeHeaderJson(metadata))
}

export const setParamsHeader = (headers: Headers, params: unknown): void => {
    headers.set('X-Hedhop-Params', encodeHeaderJson(params))
}
