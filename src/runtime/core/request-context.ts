
type AsyncLocalStorageType<T> = {
    run<R>(store: T, callback: () => R): R;
    getStore(): T | undefined;
};

let AsyncLocalStorageImpl: (new <T>() => AsyncLocalStorageType<T>) | null = null;

if (typeof globalThis !== 'undefined' && typeof (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node === 'string') {
    try {
        const asyncHooks = require('async_hooks');
        AsyncLocalStorageImpl = asyncHooks.AsyncLocalStorage;
    } catch {
    }
}


interface LazyResource<T> {
    instance: T | null;
    factory: () => T;
}

interface InternalRequestContext {
    startTime: number;
    requestId: string;
    locals: Map<string, unknown>;
    _resources: Map<string, LazyResource<unknown>>;
}

export interface RequestContext {
    readonly startTime: number;
    readonly requestId: string;
    readonly locals: Map<string, unknown>;
    getResource<T>(key: string): T | null;
    registerResource<T>(key: string, factory: () => T): void;
}

export interface RequestContextOptions {
    requestId?: string;
}


class BrowserContextStorage<T> {
    private store: T | undefined = undefined;

    run<R>(value: T, callback: () => R): R {
        const previous = this.store;
        this.store = value;
        try {
            return callback();
        } finally {
            this.store = previous;
        }
    }

    getStore(): T | undefined {
        return this.store;
    }
}

const requestStore: { run<R>(store: InternalRequestContext, callback: () => R): R; getStore(): InternalRequestContext | undefined } =
    AsyncLocalStorageImpl
        ? new AsyncLocalStorageImpl<InternalRequestContext>()
        : new BrowserContextStorage<InternalRequestContext>();


let requestIdCounter = 0;

function generateRequestId(): string {
    const timestamp = Date.now().toString(36);
    const counter = (requestIdCounter++).toString(36);
    return `req_${timestamp}_${counter}`;
}


function wrapContext(internal: InternalRequestContext): RequestContext {
    return {
        startTime: internal.startTime,
        requestId: internal.requestId,
        locals: internal.locals,

        getResource<T>(key: string): T | null {
            const resource = internal._resources.get(key) as LazyResource<T> | undefined;
            if (!resource) return null;
            if (resource.instance === null) resource.instance = resource.factory();
            return resource.instance;
        },

        registerResource<T>(key: string, factory: () => T): void {
            internal._resources.set(key, { instance: null, factory });
        },
    };
}


export function runWithRequestContext<T>(
    fn: () => T | Promise<T>,
    options: RequestContextOptions = {}
): T | Promise<T> {
    const internal: InternalRequestContext = {
        startTime: Date.now(),
        requestId: options.requestId ?? generateRequestId(),
        locals: new Map(),
        _resources: new Map(),
    };
    return requestStore.run(internal, fn);
}

export function getRequestContext(): RequestContext {
    const internal = requestStore.getStore();
    if (!internal) {
        throw new Error('[Hedhop] No request context available. Ensure this code is running inside runWithRequestContext().');
    }
    return wrapContext(internal);
}

export function tryGetRequestContext(): RequestContext | null {
    const internal = requestStore.getStore();
    return internal ? wrapContext(internal) : null;
}

export function hasRequestContext(): boolean {
    return requestStore.getStore() !== undefined;
}

export function getRequestId(): string {
    return getRequestContext().requestId;
}

export function getRequestDuration(): number {
    return Date.now() - getRequestContext().startTime;
}


export function requestContextMiddleware(options: RequestContextOptions = {}) {
    return (_req: unknown, _res: unknown, next: () => void) => {
        runWithRequestContext(() => next(), options);
    };
}


export const RESOURCE_KEYS = {
    ARENA: 'hedhop:arena',
    SECURITY: 'hedhop:security',
} as const;

