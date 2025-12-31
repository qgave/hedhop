type SignalGetter<T> = () => T;
type SignalSetter<T> = (value: T | ((prev: T) => T)) => void;
type EffectCleanup = () => void;
type SubscriberSet = Set<EffectContext>;

interface EffectContext {
    execute: () => void;
    dependencies: Set<SubscriberSet>;
    disposed: boolean;
    cleanup: EffectCleanup | void;
}

let currentEffect: EffectContext | null = null;
const effectStack: (EffectContext | null)[] = [];
let batchDepth = 0;
const pendingEffects = new Set<EffectContext>();

export function createSignal<T>(initialValue: T): [SignalGetter<T>, SignalSetter<T>] {
    let value = initialValue;
    const subscribers = new Set<EffectContext>();

    const getter: SignalGetter<T> = () => {
        if (currentEffect && !currentEffect.disposed) {
            subscribers.add(currentEffect);
            currentEffect.dependencies.add(subscribers);
        }
        return value;
    };

    const setter: SignalSetter<T> = (next) => {
        const resolved = typeof next === 'function'
            ? (next as (prev: T) => T)(value)
            : next;

        if (!Object.is(resolved, value)) {
            value = resolved;

            for (const effect of [...subscribers]) {
                if (effect.disposed) {
                    subscribers.delete(effect);
                    continue;
                }

                if (batchDepth > 0) {
                    pendingEffects.add(effect);
                } else {
                    effect.execute();
                }
            }
        }
    };

    return [getter, setter];
}

export function createEffect(fn: () => void | EffectCleanup): EffectCleanup {
    const context: EffectContext = {
        execute: () => runEffect(context, fn),
        dependencies: new Set(),
        disposed: false,
        cleanup: undefined,
    };

    context.execute();
    return () => disposeEffect(context);
}

function runEffect(context: EffectContext, fn: () => void | EffectCleanup): void {
    if (context.disposed) return;

    if (context.cleanup) {
        context.cleanup();
        context.cleanup = undefined;
    }

    cleanupDependencies(context);
    effectStack.push(currentEffect);
    currentEffect = context;

    try {
        context.cleanup = fn();
    } finally {
        currentEffect = effectStack.pop() ?? null;
    }
}

function cleanupDependencies(context: EffectContext): void {
    for (const depSet of context.dependencies) depSet.delete(context);
    context.dependencies.clear();
}

function disposeEffect(context: EffectContext): void {
    if (context.disposed) return;

    context.disposed = true;

    if (context.cleanup) {
        context.cleanup();
        context.cleanup = undefined;
    }

    cleanupDependencies(context);
    pendingEffects.delete(context);
}

export function createMemo<T>(fn: () => T): SignalGetter<T> {
    const [getter, setter] = createSignal<T | undefined>(undefined);
    createEffect(() => setter(fn()));
    return getter as SignalGetter<T>;
}

export function batch(fn: () => void): void {
    batchDepth++;
    try {
        fn();
    } finally {
        batchDepth--;
        if (batchDepth === 0 && pendingEffects.size > 0) {
            const effects = [...pendingEffects];
            pendingEffects.clear();
            for (const effect of effects) {
                if (!effect.disposed) effect.execute();
            }
        }
    }
}

export function isTracking(): boolean {
    return currentEffect !== null && !currentEffect.disposed;
}

export function untrack<T>(fn: () => T): T {
    const prevEffect = currentEffect;
    currentEffect = null;
    try {
        return fn();
    } finally {
        currentEffect = prevEffect;
    }
}

export function getBatchDepth(): number { return batchDepth; }
export function isBatching(): boolean { return batchDepth > 0; }

export interface ResourceState<T> {
    loading: boolean;
    data: T | undefined;
    error: Error | undefined;
}

export interface ResourceControls<T> {
    refetch: () => Promise<void>;
    mutate: (value: T | ((prev: T | undefined) => T)) => void;
}

export function createResource<T>(
    fetcher: () => Promise<T>,
    options: { initialValue?: T; immediate?: boolean } = {}
): [SignalGetter<ResourceState<T>>, ResourceControls<T>] {
    const { initialValue, immediate = true } = options;

    const [state, setState] = createSignal<ResourceState<T>>({
        loading: immediate,
        data: initialValue,
        error: undefined,
    });

    const load = async (): Promise<void> => {
        setState(prev => ({ ...prev, loading: true, error: undefined }));

        try {
            const data = await fetcher();
            setState({ loading: false, data, error: undefined });
        } catch (err) {
            setState(prev => ({
                loading: false,
                data: prev.data,
                error: err instanceof Error ? err : new Error(String(err)),
            }));
        }
    };

    const mutate = (value: T | ((prev: T | undefined) => T)): void => {
        setState(prev => {
            const newData = typeof value === 'function'
                ? (value as (prev: T | undefined) => T)(prev.data)
                : value;
            return { ...prev, data: newData };
        });
    };

    if (immediate) load();

    return [state, { refetch: load, mutate }];
}
