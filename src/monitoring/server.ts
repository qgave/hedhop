import { readErrorDigest } from '../shared/utils/error-digest'

export interface ServerTimingMetric {
    name: string
    description?: string
    duration: number
}

export interface ServerErrorLogRecord {
    level: 'error'
    event: 'server.request.error'
    method: string
    path: string
    status: number
    durationMs: number
    error: {
        name: string
        message: string
        digest?: string
        stack?: string
    }
}

export interface ServerErrorLogOptions {
    status?: number
    durationMs?: number
    dev?: boolean
}

type ErrorRecord = ServerErrorLogRecord['error']

const TIMING_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g
const DESCRIPTION_UNSAFE_RE = /["\u0000-\u001F\u007F]/g
const METHOD_RE = /^[A-Z]{1,10}$/
const MAX_DESCRIPTION_LENGTH = 64
const MAX_PATH_LENGTH = 256
const MAX_ERROR_MESSAGE_LENGTH = 500
const MAX_ERROR_STACK_LENGTH = 2000

const roundDuration = (durationMs: number): number => {
    if (!Number.isFinite(durationMs) || durationMs < 0) return 0
    return Math.round(durationMs * 10) / 10
}

const stripControlChars = (value: string): string => value.replace(CONTROL_CHARS_RE, '')

/** @internal */
export const sanitizeTimingName = (name: unknown): string | null => {
    if (typeof name !== 'string') return null
    const trimmed = name.trim()
    return TIMING_NAME_RE.test(trimmed) ? trimmed : null
}

/** @internal */
export const sanitizeTimingDescription = (description: unknown): string => {
    if (typeof description !== 'string') return ''
    return description.replace(DESCRIPTION_UNSAFE_RE, '').slice(0, MAX_DESCRIPTION_LENGTH)
}

const formatTimingMetric = (metric: ServerTimingMetric): string | null => {
    const name = sanitizeTimingName(metric.name)
    if (!name) return null
    const duration = roundDuration(metric.duration).toFixed(1)
    const description = sanitizeTimingDescription(metric.description)
    return description
        ? `${name};desc="${description}";dur=${duration}`
        : `${name};dur=${duration}`
}

/** @internal */
export const formatServerTiming = (metrics: readonly ServerTimingMetric[]): string => {
    const parts: string[] = []
    for (const metric of metrics) {
        if (!metric) continue
        const formatted = formatTimingMetric(metric)
        if (formatted) parts.push(formatted)
    }
    return parts.join(', ')
}

export const applyServerTiming = (
    response: Response,
    metrics: readonly ServerTimingMetric[]
): Response => {
    if (response.headers.has('Server-Timing')) return response
    const header = formatServerTiming(metrics)
    if (!header) return response
    try {
        response.headers.set('Server-Timing', header)
        return response
    } catch {
        const headers = new Headers(response.headers)
        headers.set('Server-Timing', header)
        return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
        })
    }
}

const sanitizeMethod = (method: unknown): string => {
    const value = typeof method === 'string' ? method.toUpperCase() : ''
    return METHOD_RE.test(value) ? value : 'UNKNOWN'
}

const readRequestUrl = (input: string | URL | Request): string => {
    if (typeof input === 'string') return input
    return 'url' in input ? input.url : input.href
}

/** @internal */
export const sanitizeRequestPath = (input: string | URL | Request): string => {
    const raw = readRequestUrl(input)
    let path = '/'
    try {
        path = new URL(raw, 'http://hedhop.local').pathname
    } catch {
        path = raw.split(/[?#]/, 1)[0] ?? '/'
    }
    const cleaned = stripControlChars(path).slice(0, MAX_PATH_LENGTH)
    return cleaned || '/'
}

/** @internal */
export const isAbortLikeError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') return false
    const item = error as { name?: unknown; code?: unknown }
    return item.name === 'AbortError' ||
        item.name === 'TimeoutError' ||
        item.code === 'ABORT_ERR' ||
        item.code === 'ETIMEDOUT'
}

const sanitizeErrorText = (message: string): string =>
    stripControlChars(message).slice(0, MAX_ERROR_MESSAGE_LENGTH)

const stringifyUnknownError = (error: unknown): string | undefined => {
    if (typeof error === 'string') return error
    try {
        return JSON.stringify(error)
    } catch {
        return 'Unknown error'
    }
}

const serializeError = (error: unknown, dev: boolean): ErrorRecord => {
    if (!(error instanceof Error)) {
        return {
            name: 'Error',
            message: sanitizeErrorText(stringifyUnknownError(error) || 'Unknown error'),
        }
    }

    const record: ErrorRecord = {
        name: error.name || 'Error',
        message: sanitizeErrorText(error.message || ''),
    }
    const digest = readErrorDigest(error)
    if (digest !== undefined) record.digest = digest
    if (dev && typeof error.stack === 'string') {
        record.stack = stripControlChars(error.stack).slice(0, MAX_ERROR_STACK_LENGTH)
    }
    return record
}

const normalizeStatus = (status: unknown): number =>
    typeof status === 'number' && Number.isInteger(status) ? status : 500

/** @internal */
export const createServerErrorRecord = (
    error: unknown,
    request: Request,
    options: ServerErrorLogOptions = {}
): ServerErrorLogRecord => {
    const dev = options.dev ?? false
    return {
        level: 'error',
        event: 'server.request.error',
        method: sanitizeMethod(request.method),
        path: sanitizeRequestPath(request),
        status: normalizeStatus(options.status),
        durationMs: roundDuration(options.durationMs ?? 0),
        error: serializeError(error, dev),
    }
}

export const logServerError = (
    error: unknown,
    request: Request,
    options: ServerErrorLogOptions = {}
): ServerErrorLogRecord | null => {
    const dev = options.dev ?? false
    if ((options.status ?? 500) < 500) return null
    if (!dev && isAbortLikeError(error)) return null
    const record = createServerErrorRecord(error, request, { ...options, dev })
    console.error(`[Hedhop] Unhandled server error: ${JSON.stringify(record)}`)
    return record
}
