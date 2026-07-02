export const cancelStream = (stream: ReadableStream | undefined): void => {
    if (!stream) return
    void stream.cancel().catch(() => {})
}

export const abortReason = (signal: AbortSignal): unknown =>
    signal.reason ?? new DOMException('The operation was aborted', 'AbortError')

export const raceWithSignal = <T,>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
    if (!signal) return promise
    if (signal.aborted) {
        void promise.catch(() => {})
        return Promise.reject(abortReason(signal))
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => reject(abortReason(signal))
        signal.addEventListener('abort', onAbort, { once: true })
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort)
                resolve(value)
            },
            (error: unknown) => {
                signal.removeEventListener('abort', onAbort)
                reject(error)
            },
        )
    })
}

export const waitForModuleTurn = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 0))
