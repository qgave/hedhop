import type { ReactNode } from 'react';
import type { HydrationOptions, Root, RootOptions } from 'react-dom/client';
import { createRootErrorOptions, reportHydrationError, type RootErrorOptions } from './hydration-errors';
import { logHydrationComplete } from './hydration-log';
import { renderHydrationOverlay } from './overlay';
import { setCurrentParams } from '../../navigation/params';
import type { InitialRscPayload, ResolvedInitialRscPayload } from './types';

interface HydrationWindow {
    location: Pick<Location, 'pathname' | 'search' | 'hash'>;
    history: Pick<History, 'replaceState'>;
}

export interface HydrationDeps {
    document: Document;
    window: HydrationWindow;
    startTransition: (callback: () => void) => void;
    hydrateRoot: (container: Document, content: ReactNode, options: HydrationOptions) => Root;
    createRoot: (container: Document, options?: RootOptions) => Root;
    setReactRoot: (root: Root) => void;
    rootErrorOptions: RootErrorOptions;
}

/** @internal */
export const detectSsrFallback = (doc: Pick<Document, 'querySelector'> = document): boolean =>
    doc.querySelector('.hedhop-ssr-fallback') !== null;

/** @internal */
export const resolveFinalHref = (
    payload: Pick<InitialRscPayload, 'finalHref'>,
    location: HydrationWindow['location']
): string =>
    payload.finalHref ??
    `${location.pathname}${location.search}${location.hash}`;

const replaceInitialHistory = (
    payload: ResolvedInitialRscPayload,
    deps: HydrationDeps
): void => {
    deps.window.history.replaceState(
        { spa: true },
        '',
        resolveFinalHref(payload, deps.window.location)
    );
};

/** @internal */
export const hydrateFromPayload = (
    payload: ResolvedInitialRscPayload,
    deps: HydrationDeps
): void => {
    setCurrentParams(payload.params ?? {});
    deps.startTransition(() => {
        const root = deps.hydrateRoot(deps.document, payload.root, {
            formState: payload.formState,
            ...deps.rootErrorOptions,
        });
        deps.setReactRoot(root);
    });
    replaceInitialHistory(payload, deps);
};

/** @internal */
export const renderFullPage = (
    payload: ResolvedInitialRscPayload,
    deps: HydrationDeps
): void => {
    setCurrentParams(payload.params ?? {});
    const hasFormState = payload.formState !== undefined && payload.formState !== null;
    const root = hasFormState
        ? deps.hydrateRoot(deps.document, payload.root, {
            formState: payload.formState,
            ...deps.rootErrorOptions,
        })
        : deps.createRoot(deps.document, deps.rootErrorOptions);
    if (!hasFormState) root.render(payload.root);
    deps.setReactRoot(root);
    replaceInitialHistory(payload, deps);
};

export interface HydrateClientOptions extends Omit<HydrationDeps, 'document' | 'window' | 'rootErrorOptions'> {
    dev: boolean;
    fetchPayload: () => Promise<ResolvedInitialRscPayload>;
    initNavigation: () => void;
    globalDelegator: { init: () => void };
    announceRoute: (pathname: string) => void;
    document?: Document;
    window?: HydrationWindow;
    now?: () => number;
    rootErrorOptions?: RootErrorOptions;
    logHydrationComplete?: (startTime: number, ssrFailed: boolean) => void;
    reportHydrationError?: (error: unknown) => void;
    renderHydrationOverlay?: (error: unknown) => void;
}

export const hydrateClient = async (options: HydrateClientOptions): Promise<void> => {
    const doc = options.document ?? document;
    const win = options.window ?? window;
    const ssrFailed = detectSsrFallback(doc);
    if (options.dev && ssrFailed) {
        console.log('[Hedhop] SSR fallback detected, using createRoot');
    }

    const deps: HydrationDeps = {
        document: doc,
        window: win,
        startTransition: options.startTransition,
        hydrateRoot: options.hydrateRoot,
        createRoot: options.createRoot,
        setReactRoot: options.setReactRoot,
        rootErrorOptions: options.rootErrorOptions ?? createRootErrorOptions(options.dev),
    };
    const now = options.now ?? (() => performance.now());
    const logComplete = options.logHydrationComplete ??
        ((startTime, failed) => logHydrationComplete(startTime, failed, options.dev));
    const reportFailed = options.reportHydrationError ??
        ((error) => reportHydrationError('failed', error, undefined, { dev: options.dev }));
    const renderOverlay = options.renderHydrationOverlay ??
        ((error) => renderHydrationOverlay(error, doc));

    const hydrateFromInjectedPayload = async (): Promise<void> => {
        const payload = await options.fetchPayload();
        hydrateFromPayload(payload, deps);
    };
    const renderFullPageFromFetch = async (): Promise<void> => {
        const payload = await options.fetchPayload();
        renderFullPage(payload, deps);
    };

    const initialize = (label: string, init: () => void): void => {
        try {
            init();
        } catch (error) {
            reportFailed(error);
            console.error(`[Hedhop] ${label} initialization failed:`, error);
        }
    };
    initialize('Navigation', () => options.initNavigation());
    initialize('Link delegation', () => options.globalDelegator.init());

    try {
        const startTime = now();
        if (ssrFailed) await renderFullPageFromFetch();
        else await hydrateFromInjectedPayload();

        logComplete(startTime, ssrFailed);
        options.announceRoute(win.location.pathname);
    } catch (error) {
        reportFailed(error);
        console.error('[Hedhop] Hydration failed:', error);

        // injected payload missing/corrupt: recover by fetching the RSC document
        try {
            await renderFullPageFromFetch();
            return;
        } catch (recoveryError) {
            console.error('[Hedhop] Hydration recovery failed:', recoveryError);
        }

        if (options.dev) renderOverlay(error);
    }
};
