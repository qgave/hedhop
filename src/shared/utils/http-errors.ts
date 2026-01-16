const MAX_CAUSE_DEPTH = 4
const PAYLOAD_TOO_LARGE_MESSAGE_RE = /payload too large|body exceeded|request entity too large/i

interface ErrorLike {
    name?: unknown
    status?: unknown
    statusCode?: unknown
    message?: unknown
    cause?: unknown
}

const readProperty = (item: ErrorLike, key: keyof ErrorLike): unknown => {
    try {
        return item[key]
    } catch {
        return undefined
    }
}

export const isPayloadTooLargeError = (error: unknown): boolean => {
    let current: unknown = error
    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current; depth++) {
        if (typeof current !== 'object') break
        const item = current as ErrorLike
        const message = readProperty(item, 'message')
        if (
            readProperty(item, 'name') === 'PayloadTooLargeError' ||
            readProperty(item, 'status') === 413 ||
            readProperty(item, 'statusCode') === 413 ||
            (typeof message === 'string' && PAYLOAD_TOO_LARGE_MESSAGE_RE.test(message))
        ) return true
        current = readProperty(item, 'cause')
    }
    return false
}
