import type { PageConfig } from '../../api/types/index';

interface StorageInterface<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
}

export interface HedhopContext {
    request: Request;
    config: PageConfig;
}

let implementation: StorageInterface<HedhopContext> | undefined;

const noopStorage: StorageInterface<HedhopContext> = {
    getStore: () => undefined,
    run: (_, cb) => cb()
};

export function setContextStorage(impl: StorageInterface<HedhopContext>) {
    implementation = impl;
}

export const requestContext = {
    getStore: () => (implementation || noopStorage).getStore(),
    run: <R>(store: HedhopContext, callback: () => R): R =>
        (implementation || noopStorage).run(store, callback)
};

export function getRequest(): Request {
    const store = requestContext.getStore();
    if (store) return store.request;

    throw new Error(
        typeof window !== 'undefined'
            ? '[Hedhop] getRequest() is server-only'
            : '[Hedhop] No active request context'
    );
}

export function getPageConfig(): PageConfig {
    return requestContext.getStore()?.config || {};
}
