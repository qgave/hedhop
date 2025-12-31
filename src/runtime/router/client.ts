import { createFromReadableStream } from '@vitejs/plugin-rsc/browser';
import type { Root } from 'react-dom/client';
import { startTransition, type ReactNode } from 'react';
import { updateDocumentMeta } from '../../engine/router/meta';
import type { PageMetadata, NavigationState } from '../../api/types/index';
import { getNavigationFSM } from './fsm';

const REQUEST_TIMEOUT_MS = 10_000;
const PREFETCH_CACHE_TTL = 30_000;
const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 500;

function validateMetadata(data: unknown): PageMetadata | undefined {
    if (!data || typeof data !== 'object') return undefined;

    const meta = data as Record<string, unknown>;
    const result: PageMetadata = {};
    let hasProperties = false;

    if (typeof meta.title === 'string' && meta.title.length > 0) {
        result.title = meta.title.substring(0, MAX_TITLE_LENGTH);
        hasProperties = true;
    }
    if (typeof meta.description === 'string' && meta.description.length > 0) {
        result.description = meta.description.substring(0, MAX_DESCRIPTION_LENGTH);
        hasProperties = true;
    }

    return hasProperties ? result : undefined;
}

let reactRoot: Root | null = null;
let isRouterReady = false;
let currentNavigation: AbortController | null = null;
let currentPath = typeof window !== 'undefined' ? window.location.pathname : '/';
let isPending = false;

const prefetchCache = new Map<string, Promise<ReactNode>>();
const scrollPositions = new Map<string, number>();

type NavigationListener = (pathname: string, metadata?: PageMetadata) => void;
type NavigationStateListener = (state: NavigationState) => void;

const navigationListeners = new Set<NavigationListener>();
const stateListeners = new Set<NavigationStateListener>();

export function setReactRoot(root: Root): void {
    reactRoot = root;
    isRouterReady = true;
}

export function getReactRoot(): Root | null {
    return reactRoot;
}

export function isReady(): boolean {
    return isRouterReady;
}

let cachedState: NavigationState = {
    isPending: false,
    currentPath: typeof window !== 'undefined' ? window.location.pathname : '/'
};

function updateNavigationState(pending: boolean, path?: string): void {
    isPending = pending;
    if (path) currentPath = path;
    cachedState = { isPending, currentPath };
    stateListeners.forEach(listener => listener(cachedState));
}

export function getNavigationState(): NavigationState {
    return cachedState;
}

export function onNavigationStateChange(listener: NavigationStateListener): () => void {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
}

export function onNavigate(listener: NavigationListener): () => void {
    navigationListeners.add(listener);
    return () => navigationListeners.delete(listener);
}

export async function prefetch(href: string): Promise<void> {
    if (prefetchCache.has(href)) return;

    const promise = fetchRscContent(href);
    prefetchCache.set(href, promise.then(r => r.content));
    setTimeout(() => prefetchCache.delete(href), PREFETCH_CACHE_TTL);
}

export async function navigate(
    href: string,
    options: { replace?: boolean; scroll?: boolean } = {}
): Promise<void> {
    const fsm = getNavigationFSM();

    if (!reactRoot) {
        window.location.href = href;
        return;
    }

    scrollPositions.set(currentPath, window.scrollY);

    if (currentNavigation) {
        currentNavigation.abort();
        fsm.send('CANCEL');
    }
    currentNavigation = new AbortController();

    fsm.send('NAVIGATE', { pathname: href });
    updateNavigationState(true, href);

    const historyMethod = options.replace ? 'replaceState' : 'pushState';
    window.history[historyMethod]({ spa: true, scrollY: 0 }, '', href);

    try {
        await renderRoute(href, currentNavigation.signal, options.scroll !== false);
        fsm.send('COMPLETE');
    } catch (error) {
        if ((error as Error).name !== 'AbortError') {
            fsm.send('ERROR', { error: error as Error });
        }
        throw error;
    }
}

function restoreScroll(pathname: string, immediate: boolean = false): void {
    const savedPosition = scrollPositions.get(pathname);
    const scrollTo = savedPosition ?? 0;

    if (immediate) {
        window.scrollTo(0, scrollTo);
    } else {
        requestAnimationFrame(() => window.scrollTo(0, scrollTo));
    }
}

interface FetchResult {
    content: ReactNode;
    metadata?: PageMetadata;
}

async function fetchRscContent(pathname: string, signal?: AbortSignal): Promise<FetchResult> {
    const rscUrl = pathname + '.rsc';

    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const response = await fetch(rscUrl, { signal: combinedSignal });

    if (!response.ok) throw new Error(`Route not found: ${pathname}`);

    const redirectUrl = response.headers.get('X-Hedhop-Redirect');
    if (redirectUrl) return fetchRscContent(redirectUrl, signal);

    let metadata: PageMetadata | undefined;
    const metaHeader = response.headers.get('X-Hedhop-Meta');
    if (metaHeader) {
        try {
            const parsed = JSON.parse(metaHeader);
            metadata = validateMetadata(parsed);
            if (metadata) updateDocumentMeta(metadata);
        } catch { }
    }

    const rscStream = response.body;
    if (!rscStream) throw new Error('Empty response body');

    const content = await createFromReadableStream(rscStream) as ReactNode;
    return { content, metadata };
}

async function renderRoute(pathname: string, signal?: AbortSignal, scrollToTop = true): Promise<void> {
    if (!reactRoot) return;

    try {
        let contentPromise = prefetchCache.get(pathname);
        let metadata: PageMetadata | undefined;

        if (contentPromise) {
            prefetchCache.delete(pathname);
        } else {
            const result = fetchRscContent(pathname, signal);
            contentPromise = result.then(r => r.content);
            result.then(r => { metadata = r.metadata; });
        }

        const content = await contentPromise;
        const root = reactRoot;
        if (signal?.aborted || !root) return;

        startTransition(() => root.render(content));
        updateNavigationState(false, pathname);
        navigationListeners.forEach(listener => listener(pathname, metadata));

        if (scrollToTop) window.scrollTo(0, 0);
    } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        updateNavigationState(false);
        throw error;
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener('popstate', (event) => {
        if (event.state?.spa && isRouterReady) {
            currentNavigation?.abort();
            currentNavigation = new AbortController();

            const pathname = window.location.pathname;
            updateNavigationState(true, pathname);

            renderRoute(pathname, currentNavigation.signal, false).then(() => {
                restoreScroll(pathname);
            });
        }
    });
}
