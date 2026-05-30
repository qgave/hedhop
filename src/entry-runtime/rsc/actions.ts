import { logServerError } from '../../monitoring/server'
import {
    actionFailedResponse,
    actionManifestUnavailableResponse,
    invalidRedirectResponse,
    isPayloadTooLargeError,
    notAllowedResponse,
    payloadTooLargeResponse,
    sanitizeRedirectTarget,
} from './http'
import type {
    ActionManifest,
    ActionOutcome,
    SecureResponse,
    ServerActionRuntime,
} from './types'

/** @internal */
export class ActionNotAllowedError extends Error {
    constructor() {
        super('Server Action is not reachable from this route')
        this.name = 'ActionNotAllowedError'
    }
}

const normalizeActionError = (error: unknown, prod = false): Error => {
    if (prod) {
        // prod: no exception internals to the browser; expected validation errors go in returned state
        const generic = new Error('Server Action failed')
        generic.name = 'Error'
        return generic
    }
    if (error instanceof Error) return error
    if (typeof error === 'string') return new Error(error)
    if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
        return new Error(String(error))
    }
    if (error && typeof error === 'object') {
        try {
            const record = error as { name?: unknown; message?: unknown }
            const message = typeof record.message === 'string' && record.message
                ? record.message
                : 'Server Action failed'
            const normalized = new Error(message)
            if (typeof record.name === 'string' && record.name) normalized.name = record.name
            return normalized
        } catch {
            return new Error('Server Action failed')
        }
    }
    return new Error('Server Action failed')
}

export const getAllowedActions = (
    actionManifest: ActionManifest,
    result: { pagePath?: string; layoutPaths?: string[] }
): Set<string> | null => {
    if (!actionManifest) return null
    const allowed = new Set<string>()
    for (const id of actionManifest.pages[result.pagePath ?? ''] ?? []) allowed.add(id)
    for (const layout of result.layoutPaths ?? []) {
        for (const id of actionManifest.layouts[layout] ?? []) allowed.add(id)
    }
    return allowed
}

/** @internal */
export const assertReachable = (allowed: Set<string> | null) =>
    (metadata: { id: string; name: string }) => {
        if (!allowed) return
        const reference = `${metadata.id}#${metadata.name}`
        if (!allowed.has(reference)) throw new ActionNotAllowedError()
    }

export type ServerActionContext = {
    runtime: ServerActionRuntime
    secure: SecureResponse
    prod?: boolean
    request?: Request
}

/** @internal */
export const normalizeActionResult = (
    result: unknown,
    isRscRequest: boolean,
    secure: SecureResponse
): ActionOutcome | null => {
    if (!(result instanceof Response)) return null
    const location = result.headers.get('location')
    const isRedirect = location !== null && result.status >= 300 && result.status < 400
    if (!isRedirect) return { response: secure(result) }

    const target = sanitizeRedirectTarget(location)
    if (!target) return { response: invalidRedirectResponse(secure) }

    const headers = new Headers(result.headers)
    if (isRscRequest) {
        headers.delete('Location')
        headers.set('X-Hedhop-Redirect', target)
        return { response: secure(new Response(null, { status: 200, headers })) }
    }
    headers.set('Location', target)
    return {
        response: secure(new Response(result.body, {
            status: result.status,
            statusText: result.statusText,
            headers,
        })),
    }
}

/** @internal */
export const executeRscAction = async (
    request: Request,
    actionId: string,
    allowedActions: Set<string> | null,
    context: ServerActionContext
): Promise<ActionOutcome> => {
    const { runtime, secure, prod = false, request: actionRequest } = context
    let temporaryReferences: unknown
    let args: unknown[]
    try {
        const contentType = request.headers.get('content-type') ?? ''
        const body = contentType.startsWith('multipart/form-data')
            ? await request.formData()
            : await request.text()
        temporaryReferences = runtime.createTemporaryReferenceSet()
        args = await runtime.decodeReply(
            body,
            { temporaryReferences },
            { onServerReference: assertReachable(allowedActions) }
        )
    } catch (error) {
        if (error instanceof ActionNotAllowedError) return { response: notAllowedResponse(secure) }
        if (isPayloadTooLargeError(error)) return { response: payloadTooLargeResponse(secure) }
        return {
            returnValue: { ok: false, data: normalizeActionError(error, prod) },
            actionStatus: 400,
            temporaryReferences,
        }
    }

    try {
        const action = await runtime.loadServerAction(actionId)
        const result = await action.apply(null, args)
        const responseOutcome = normalizeActionResult(result, true, secure)
        if (responseOutcome) return responseOutcome
        return {
            returnValue: { ok: true, data: result },
            temporaryReferences,
        }
    } catch (error) {
        if (error instanceof ActionNotAllowedError) return { response: notAllowedResponse(secure) }
        if (isPayloadTooLargeError(error)) return { response: payloadTooLargeResponse(secure) }
        if (actionRequest) logServerError(error, actionRequest, { dev: !prod, status: 500 })
        return {
            returnValue: { ok: false, data: normalizeActionError(error, prod) },
            temporaryReferences,
        }
    }
}

/** @internal */
export const executeProgressiveAction = async (
    form: FormData,
    allowedActions: Set<string> | null,
    context: ServerActionContext
): Promise<ActionOutcome> => {
    const { runtime, secure, prod = false, request: actionRequest } = context
    try {
        const decodedAction = await runtime.decodeAction(form, {
            onServerReference: assertReachable(allowedActions),
        })
        const actionResult = await decodedAction()
        const responseOutcome = normalizeActionResult(actionResult, false, secure)
        if (responseOutcome) return responseOutcome
        return { formState: await runtime.decodeFormState(actionResult, form) }
    } catch (error) {
        if (error instanceof ActionNotAllowedError) return { response: notAllowedResponse(secure) }
        if (isPayloadTooLargeError(error)) return { response: payloadTooLargeResponse(secure) }
        if (actionRequest) logServerError(error, actionRequest, { dev: !prod, status: 500 })
        return { response: actionFailedResponse(secure) }
    }
}

export type HandleServerActionsOptions = {
    request: Request
    isRscRequest: boolean
    actionId: string | undefined
    progressiveForm: FormData | undefined
    allowedActions: Set<string> | null
    manifest: ActionManifest
    prod: boolean
    runtime: ServerActionRuntime
    secure: SecureResponse
}

export const handleServerActions = async (
    options: HandleServerActionsOptions
): Promise<ActionOutcome> => {
    const {
        request,
        isRscRequest,
        actionId,
        progressiveForm,
        allowedActions,
        manifest,
        prod,
        runtime,
        secure,
    } = options
    if ((actionId || progressiveForm) && !manifest && prod) {
        return { response: actionManifestUnavailableResponse(secure) }
    }
    if ((actionId || progressiveForm) && !manifest && !prod) {
        console.warn('[Hedhop] Server Action manifest unavailable in development; reachability checks are disabled.')
    }
    if (isRscRequest && request.method === 'POST' && actionId) {
        if (allowedActions && !allowedActions.has(actionId)) {
            return { response: notAllowedResponse(secure) }
        }
        return executeRscAction(request, actionId, allowedActions, { runtime, secure, prod, request })
    }
    if (progressiveForm) {
        return executeProgressiveAction(progressiveForm, allowedActions, { runtime, secure, prod, request })
    }
    return {}
}
