import { createFromReadableStream } from '@vitejs/plugin-rsc/browser';
import { hydrateRoot, createRoot } from 'react-dom/client';
import { setReactRoot } from '../../engine/router/index';
import { initRuntime, getRuntime, type HydrationStrategy } from '../hydration/micro';
import { globalDelegator } from '../router/delegator';
import { updateDocumentMeta } from '../../engine/router/meta';
import { trackVitals } from '../../features/monitoring/index';
import type { Meta } from '../../api/types/index';

interface HydrationOptions {
    enableSelectiveHydration?: boolean;
    debug?: boolean;
}

function initializeRuntime(options: HydrationOptions = {}): void {
    const { enableSelectiveHydration = true, debug = false } = options;
    globalDelegator.init();

    if (!enableSelectiveHydration) return;

    initRuntime({ debug });

    if (debug) {
        console.log('[Hedhop] Selective hydration enabled');
        setInterval(() => {
            const stats = getRuntime().getStats();
            if (stats.total > 0) console.log('[Hedhop Islands]', stats);
        }, 5000);
    }
}

function scanAndRegisterIslands(): void {
    const islands = document.querySelectorAll('[data-island="true"]');

    islands.forEach((element) => {
        const htmlElement = element as HTMLElement;
        const id = htmlElement.getAttribute('data-island-id') ||
            htmlElement.id ||
            `island-${Math.random().toString(36).slice(2, 11)}`;

        const strategy = (htmlElement.getAttribute('data-hydrate') || 'visible') as HydrationStrategy;

        getRuntime().registerIsland({
            id,
            element: htmlElement,
            component: async () => null,
            strategy,
        });
    });

    if (import.meta.env.DEV) {
        console.log(`[Hedhop] Registered ${islands.length} islands`);
    }
}

async function fetchRscContent(): Promise<React.ReactNode> {
    const rscUrl = window.location.pathname + '.rsc';
    const response = await fetch(rscUrl);

    if (!response.ok) {
        throw new Error(`Failed to fetch RSC: ${response.status}`);
    }

    const metaHeader = response.headers.get('X-Hedhop-Meta');
    if (metaHeader) {
        try {
            const metadata = JSON.parse(metaHeader) as Meta;
            updateDocumentMeta(metadata);
        } catch (e) {
            console.warn('[Hedhop] Failed to parse page metadata:', e);
        }
    }

    const rscStream = response.body;
    if (!rscStream) {
        throw new Error('Empty response body');
    }

    return await createFromReadableStream(rscStream) as React.ReactNode;
}

async function hydrateFullPage(appRoot: HTMLElement): Promise<void> {
    const content = await fetchRscContent();
    const { startTransition } = await import('react');

    startTransition(() => {
        const root = hydrateRoot(appRoot, content);
        setReactRoot(root);
    });

    window.history.replaceState({ spa: true }, '');
}

async function renderFullPage(appRoot: HTMLElement): Promise<void> {
    const content = await fetchRscContent();
    const root = createRoot(appRoot);
    root.render(content as React.ReactElement);
    setReactRoot(root);
    window.history.replaceState({ spa: true }, '');
}

async function hydrateSelectively(appRoot: HTMLElement, ssrFailed: boolean): Promise<void> {
    const startTime = performance.now();
    scanAndRegisterIslands();

    if (ssrFailed) {
        await renderFullPage(appRoot);
    } else {
        await hydrateFullPage(appRoot);
    }

    if (import.meta.env.DEV) {
        const mode = ssrFailed ? 'client render' : 'hydration';
        console.log(`[Hedhop] Selective ${mode} completed in ${(performance.now() - startTime).toFixed(2)}ms`);
    }
}

async function hydrate(): Promise<void> {
    const appRoot = document.getElementById('app-root');
    if (!appRoot) {
        throw new Error('[Hedhop] Missing #app-root element');
    }

    const ssrFailed = appRoot.dataset.ssrFallback === 'true';
    const enableSelectiveHydration =
        appRoot.getAttribute('data-selective-hydration') === 'true' ||
        import.meta.env.DEV;
    const debug = import.meta.env.DEV;

    if (debug && ssrFailed) {
        console.log('[Hedhop] SSR fallback detected, using createRoot');
    }

    appRoot.style.opacity = '0.7';
    appRoot.style.pointerEvents = 'none';

    try {
        initializeRuntime({ enableSelectiveHydration, debug });

        if (enableSelectiveHydration) {
            await hydrateSelectively(appRoot, ssrFailed);
        } else if (ssrFailed) {
            await renderFullPage(appRoot);
        } else {
            await hydrateFullPage(appRoot);
        }

        appRoot.style.opacity = '';
        appRoot.style.pointerEvents = '';

        if (debug) {
            console.log('[Hedhop] Hydration successful');
            if (performance.getEntriesByType) {
                const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
                if (nav) {
                    console.log(`[Hedhop] TTI: ${(nav.domInteractive - nav.fetchStart).toFixed(2)}ms`);
                }
            }
        }
    } catch (error) {
        console.error('[Hedhop] Hydration failed:', error);
        appRoot.style.opacity = '';
        appRoot.style.pointerEvents = '';

        if (debug) {
            const escape = (s: string) => s.replace(/[&<>"']/g, c =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c] || c));

            const msg = error instanceof Error ? escape(error.message) : 'Unknown error';
            const stack = error instanceof Error ? escape(error.stack || '') : '';

            appRoot.innerHTML = `
                <div style="padding:2rem;text-align:center;font-family:system-ui">
                    <h1 style="color:#dc2626">Hydration Error</h1>
                    <p>${msg}</p>
                    <pre style="text-align:left;background:#f3f4f6;padding:1rem;border-radius:0.5rem;overflow:auto">${stack}</pre>
                    <button onclick="location.reload()" style="padding:0.5rem 1rem;cursor:pointer;margin-top:1rem">Reload</button>
                </div>`;
        }
    }
}

if (import.meta.env.DEV) {
    trackVitals((metric) => {
        const emoji = metric.rating === 'good' ? '✅' : metric.rating === 'needs-improvement' ? '⚠️' : '❌';
        console.log(`[Hedhop] ${emoji} ${metric.name}: ${metric.value.toFixed(2)}ms (${metric.rating})`);
    });


}

hydrate();
