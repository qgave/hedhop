export function lazy<T>(factory: () => T): () => T {
    let instance: T | undefined
    return () => instance ??= factory()
}

export function lazyAsync<T>(factory: () => Promise<T>): () => Promise<T> {
    let promise: Promise<T> | undefined
    return () => promise ??= factory()
}
