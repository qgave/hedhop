const MAX_ERROR_DIGEST_LENGTH = 128

export const readErrorDigest = (error: unknown): string | undefined => {
    if (!error || typeof error !== 'object') return undefined
    const digest = (error as { digest?: unknown }).digest
    return typeof digest === 'string' && digest.length > 0
        ? digest.slice(0, MAX_ERROR_DIGEST_LENGTH)
        : undefined
}
