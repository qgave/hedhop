import type { PageConfig, PageParams } from '../types';
import type { ReactNode } from 'react';

interface StorageInterface<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
}

interface HedhopContext {
    request: Request;
    config: PageConfig;
    component?: ReactNode;
    params?: PageParams;
    nonce?: string;
}

let implementation: StorageInterface<HedhopContext> | undefined;

const requestContextGetterKey = Symbol.for('hedhop.requestContext.getStore');

const registerRequestContextBridge = (storage: StorageInterface<HedhopContext>): void => {
    if (typeof window !== 'undefined') return;
    const scope = globalThis as unknown as Record<PropertyKey, unknown>;
    const previous = scope[requestContextGetterKey];
    const current = () => storage.getStore();
    if (typeof previous !== 'function') {
        scope[requestContextGetterKey] = current;
    } else if (previous !== current) {
        const readPrevious = previous as () => HedhopContext | undefined;
        scope[requestContextGetterKey] = () => readPrevious() ?? current();
    }
};

const noopStorage: StorageInterface<HedhopContext> = {
    getStore: () => undefined,
    run: (_, cb) => cb()
};

export const setContextStorage = (impl: StorageInterface<HedhopContext>) => {
    implementation = impl;
    registerRequestContextBridge(impl);
};

export const requestContext = {
    getStore: () => (implementation || noopStorage).getStore(),
    run: <R>(store: HedhopContext, callback: () => R): R =>
        (implementation || noopStorage).run(store, callback)
};

export const getRequest = (): Request => {
    const store = requestContext.getStore();
    if (store) return store.request;

    throw new Error(
        typeof window !== 'undefined'
            ? '[Hedhop] getRequest() is server-only'
            : '[Hedhop] No active request context'
    );
};

export const getPageConfig = (): PageConfig => requestContext.getStore()?.config || {};

export const getRouteComponent = (): ReactNode => requestContext.getStore()?.component ?? null;

export const getRouteNonce = (): string | undefined => requestContext.getStore()?.nonce;
