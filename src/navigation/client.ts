'use client'

import type { Root } from 'react-dom/client';
import { startTransition } from 'react';
import { announceRoute } from './announcer';
import { scheduleRouteFocus } from './focus';
import { setCurrentParams } from './params';
import { fetchRscContent, type RscFetchResult } from './rsc';
import { restoreScroll, saveScroll, scrollToHash, scrollWindowToTop } from './scroll';
import { emitNavigation, updateNavigationState } from './state';
import { currentLocationKey, locationKey, resolveUrl, toLocationHref } from './url';

export { announceRoute };
export { getNavigationState, onNavigate, onNavigationStateChange } from './state';

const PREFETCH_CACHE_TTL = 30_000;

interface PrefetchCacheEntry {
    promise: Promise<RscFetchResult>;
    timer: ReturnType<typeof setTimeout>;
}

let reactRoot: Root | null = null;
let isRouterReady = false;
let currentNavigation: AbortController | null = null;
let navigationGeneration = 0;

const prefetchCache = new Map<string, PrefetchCacheEntry>();

const clearPrefetchEntry = (key: string, entry?: PrefetchCacheEntry): void => {
    const current = prefetchCache.get(key);
    if (!current || (entry && current !== entry)) return;
    clearTimeout(current.timer);
    prefetchCache.delete(key);
};

const prefetchInvalidationListeners = new Set<() => void>();

export const onPrefetchCacheInvalidated = (listener: () => void): (() => void) => {
    prefetchInvalidationListeners.add(listener);
    return () => {
        prefetchInvalidationListeners.delete(listener);
    };
};

const clearPrefetchCache = (): void => {
    for (const entry of prefetchCache.values()) clearTimeout(entry.timer);
    prefetchCache.clear();
    prefetchInvalidationListeners.forEach((listener) => listener());
};

const createAbortError = (): Error => {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
};

const awaitWithSignal = <T,>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
    if (!signal) return promise;
    if (signal.aborted) {
        void promise.catch(() => {});
        return Promise.reject(createAbortError());
    }
    return new Promise<T>((resolve, reject) => {
        const onAbort = (): void => {
            reject(createAbortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(
            (value) => {
                signal.removeEventListener('abort', onAbort);
                resolve(value);
            },
            (error) => {
                signal.removeEventListener('abort', onAbort);
                reject(error);
            }
        );
    });
};

const startNavigation = (): { id: number; controller: AbortController } => {
    currentNavigation?.abort();
    const id = ++navigationGeneration;
    const controller = new AbortController();
    currentNavigation = controller;
    return { id, controller };
};

const isActiveNavigation = (id: number, signal?: AbortSignal): boolean =>
    id === navigationGeneration && !signal?.aborted;

export const setReactRoot = (root: Root): void => {
    reactRoot = root;
    isRouterReady = true;
};

export const getReactRoot = (): Root | null => reactRoot;

export const isReady = (): boolean => isRouterReady;

export const prefetch = async (href: string): Promise<void> => {
    const target = resolveUrl(href);
    if (target.origin !== window.location.origin) return;

    const key = locationKey(href);
    if (prefetchCache.has(key)) return;

    let entry!: PrefetchCacheEntry;
    const promise = fetchRscContent(href).then(
        (result) => {
            // a redirected prefetch (e.g. '/' -> '/login' when logged out) must not be replayed under the old key
            if (result.redirected) clearPrefetchEntry(key, entry);
            return result;
        },
        (error) => {
            clearPrefetchEntry(key, entry);
            throw error;
        }
    );
    entry = {
        promise,
        timer: setTimeout(() => clearPrefetchEntry(key, entry), PREFETCH_CACHE_TTL),
    };
    prefetchCache.set(key, entry);
    void promise.catch(() => {});
};

export const navigate = async (
    href: string,
    options: { replace?: boolean; scroll?: boolean } = {}
): Promise<void> => {
    const target = resolveUrl(href);
    if (!reactRoot) {
        window.location.href = href;
        return;
    }
    if (target.origin !== window.location.origin) {
        window.location.href = target.href;
        return;
    }
    const targetHref = toLocationHref(target);
    const previousLocation = toLocationHref(window.location);
    const scrollY = window.scrollY;
    saveScroll(currentLocationKey());

    const { id, controller } = startNavigation();
    const { signal } = controller;

    updateNavigationState(true, target.pathname);

    try {
        await renderRoute(targetHref, signal, id, options.scroll !== false, {
            mode: options.replace ? 'replace' : 'push',
            scrollY,
        });
    } catch (error) {
        if (!isActiveNavigation(id, signal)) return;

        const previousPath = resolveUrl(previousLocation).pathname;
        updateNavigationState(false, previousPath);
        restoreScroll(locationKey(previousLocation), true);
        throw error;
    }
};

const resolveRouteResult = async (href: string, signal?: AbortSignal): Promise<RscFetchResult> => {
    if (signal?.aborted) throw createAbortError();

    const key = locationKey(href);
    const entry = prefetchCache.get(key);
    if (!entry) return fetchRscContent(href, signal);

    clearPrefetchEntry(key, entry);
    const result = await awaitWithSignal(entry.promise, signal);
    if (signal?.aborted) throw createAbortError();
    if (result.redirected) {
        return fetchRscContent(href, signal);
    }
    return result;
};

type HistoryCommit =
    | { mode: 'push' | 'replace'; scrollY: number }
    | { mode: 'none' }

const commitHistory = (
    resolvedTarget: URL,
    result: RscFetchResult,
    commit: HistoryCommit
): void => {
    if (commit.mode === 'none') {
        if (result.redirected) {
            window.history.replaceState({ spa: true, scrollY: window.scrollY }, '', result.finalHref);
        }
        return;
    }
    const method = commit.mode === 'replace' ? 'replaceState' : 'pushState';
    window.history[method](
        { spa: true, scrollY: commit.scrollY },
        '',
        toLocationHref(resolvedTarget)
    );
};

const renderRoute = async (
    href: string,
    signal: AbortSignal | undefined,
    navigationId: number,
    scrollToTop = true,
    historyCommit: HistoryCommit = { mode: 'none' }
): Promise<boolean> => {
    if (!reactRoot) return false;

    const target = resolveUrl(href);
    const result = await resolveRouteResult(href, signal);
    if (!isActiveNavigation(navigationId, signal)) return false;
    const root = reactRoot;
    if (!root) return false;

    const resolvedTarget = result.redirected ? resolveUrl(result.finalHref) : target;
    if (!isActiveNavigation(navigationId, signal)) return false;
    if (result.metadata) setCurrentParams(result.metadata.params);

    startTransition(() => root.render(result.content));
    if (!isActiveNavigation(navigationId, signal)) return false;
    commitHistory(resolvedTarget, result, historyCommit);
    try {
        updateNavigationState(false, resolvedTarget.pathname);
        emitNavigation(resolvedTarget.pathname);
        announceRoute(resolvedTarget.pathname);
        scheduleRouteFocus();

        if (resolvedTarget.hash) {
            scrollToHash(resolvedTarget.hash);
        } else if (scrollToTop) {
            scrollWindowToTop();
        }
    } catch (error) {
        console.error('[Hedhop] Post-navigation update failed:', error);
    }
    return true;
};

let navigationInitialized = false;

const installMutationInvalidation = (): void => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
        try {
            return await nativeFetch(input, init);
        } finally {
            // any mutation may change server-rendered payloads, so drop prefetch cache after non-GET
            if (method !== 'GET' && method !== 'HEAD') clearPrefetchCache();
        }
    };
};

export const initNavigation = (): void => {
    if (navigationInitialized || typeof window === 'undefined') return;
    installMutationInvalidation();

    window.addEventListener('popstate', (event) => {
        if (event.state?.spa && isRouterReady) {
            const { id, controller } = startNavigation();
            const { signal } = controller;
            const href = toLocationHref(window.location);
            const key = currentLocationKey();
            updateNavigationState(true, window.location.pathname);

            void renderRoute(href, signal, id, false)
                .then((rendered) => {
                    if (rendered && isActiveNavigation(id, signal)) {
                        restoreScroll(key);
                    }
                })
                .catch(() => {
                    if (!isActiveNavigation(id, signal)) return;
                    updateNavigationState(false);
                    restoreScroll(key);
                });
        }
    });
    navigationInitialized = true;
};
