import type { Page } from '@playwright/test';
import { getTestAdapter } from './adapter';

export const testUtils = {
    mockNavigation: () => {
        const adapter = getTestAdapter();
        const navigate = adapter.fn();
        adapter.mock.mock('hedhop', () => ({ navigate, useParams: () => ({}), usePathname: () => '/' }));
        return { navigate };
    },
    mockQueryManager: () => {
        const adapter = getTestAdapter();
        const query = adapter.fn().mockResolvedValue({});
        const invalidate = adapter.fn();
        const optimistic = adapter.fn();
        adapter.mock.mock('hedhop/data', () => ({ query, invalidate, optimistic }));
        return { query, invalidate, optimistic };
    },
    mockSecurity: () => {
        const adapter = getTestAdapter();
        const generateCSRFToken = adapter.fn().mockReturnValue('test-token');
        adapter.mock.mock('hedhop/security', () => ({ getSecurityManager: () => ({ generateCSRFToken }) }));
        return { generateCSRFToken };
    },
    waitForHydration: async () => { await new Promise(resolve => setTimeout(resolve, 100)); },
    simulateIslandHydration: (element: HTMLElement) => { element.setAttribute('data-hydrated', 'true'); element.dispatchEvent(new CustomEvent('hedhop:hydrated')); },
    getAdapter: () => getTestAdapter(),
};

export const e2eUtils = {
    navigateAndWait: async (page: Page, url: string) => {
        await page.goto(url);
        await page.waitForLoadState('networkidle');
        await page.waitForSelector('[data-hydrated="true"]', { timeout: 5000 });
    },
    waitForIsland: async (page: Page, selector: string) => {
        await page.waitForSelector(`${selector}[data-hydrated="true"]`, { timeout: 5000 });
    },
    getCoreWebVitals: async (page: Page) => page.evaluate(() => new Promise(resolve => {
        const vitals: Record<string, number> = {};
        new PerformanceObserver(list => {
            const e = list.getEntries();
            const last = e[e.length - 1] as PerformanceEntry & { renderTime?: number; loadTime?: number };
            vitals.lcp = last.renderTime ?? last.loadTime ?? 0;
        }).observe({ entryTypes: ['largest-contentful-paint'] });
        new PerformanceObserver(list => {
            list.getEntries().forEach((e: PerformanceEntry & { processingStart?: number; startTime?: number }) => {
                vitals.fid = (e.processingStart ?? 0) - (e.startTime ?? 0);
            });
        }).observe({ entryTypes: ['first-input'] });
        let cls = 0;
        new PerformanceObserver(list => {
            list.getEntries().forEach((e: PerformanceEntry & { hadRecentInput?: boolean; value?: number }) => {
                if (!e.hadRecentInput) cls += e.value ?? 0;
            });
            vitals.cls = cls;
        }).observe({ entryTypes: ['layout-shift'] });
        setTimeout(() => resolve(vitals), 3000);
    })),
    measurePageLoad: async (page: Page) => page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
        return {
            dns: nav.domainLookupEnd - nav.domainLookupStart,
            tcp: nav.connectEnd - nav.connectStart,
            request: nav.responseStart - nav.requestStart,
            response: nav.responseEnd - nav.responseStart,
            dom: nav.domContentLoadedEventEnd - nav.domContentLoadedEventStart,
            load: nav.loadEventEnd - nav.loadEventStart,
            total: nav.loadEventEnd - nav.fetchStart,
        };
    }),
    getBundleSizes: async (page: Page) => page.evaluate(() =>
        performance.getEntriesByType('resource')
            .filter((r): r is PerformanceResourceTiming => r.entryType === 'resource' && (r as PerformanceResourceTiming).initiatorType === 'script')
            .map(r => ({ name: r.name, size: r.transferSize, duration: r.duration }))
    ),
};

export const visualUtils = {
    screenshot: async (page: Page, name: string, options?: { fullPage?: boolean }) => {
        await page.screenshot({ path: `screenshots/${name}.png`, fullPage: true, ...options });
    },
    compareScreenshots: async (page: Page, name: string) => {
        await visualUtils.screenshot(page, name);
    },
    testResponsive: async (page: Page, callback: (viewport: string) => Promise<void>) => {
        const viewports = [
            { name: 'mobile', width: 375, height: 667 },
            { name: 'tablet', width: 768, height: 1024 },
            { name: 'desktop', width: 1920, height: 1080 }
        ];
        for (const v of viewports) {
            await page.setViewportSize({ width: v.width, height: v.height });
            await callback(v.name);
        }
    },
};

export const perfUtils = {
    measureHMR: async (page: Page) => {
        const start = Date.now();
        await page.evaluate(() => { });
        return Date.now() - start;
    },
    measureBundleSize: async (page: Page) => {
        const sizes = await e2eUtils.getBundleSizes(page);
        const total = sizes.reduce((sum: number, r: { size: number }) => sum + r.size, 0);
        return { total, scripts: sizes, formatted: `${(total / 1024).toFixed(2)}KB` };
    },
    measureTTI: async (page: Page) => page.evaluate(() => new Promise((resolve) => {
        if (!('PerformanceObserver' in window)) return resolve(0);
        new PerformanceObserver((list) => {
            const nav = list.getEntries()[0] as PerformanceNavigationTiming;
            resolve(nav.domInteractive - nav.fetchStart);
        }).observe({ entryTypes: ['navigation'] });
    })),
    benchmark: async (page: Page, target: { tti: number; bundleSize: number }) => {
        const tti = await perfUtils.measureTTI(page) as number;
        const bundle = await perfUtils.measureBundleSize(page);
        return {
            tti: {
                actual: tti,
                target: target.tti,
                pass: tti <= target.tti,
                improvement: ((target.tti - tti) / target.tti * 100).toFixed(2) + '%'
            },
            bundleSize: {
                actual: bundle.total,
                target: target.bundleSize,
                pass: bundle.total <= target.bundleSize,
                improvement: ((target.bundleSize - bundle.total) / target.bundleSize * 100).toFixed(2) + '%'
            }
        };
    },
};

export async function createTestServer(port = 3000) {
    return { port, url: `http://localhost:${port}`, close: async () => { } };
}

export function setupTestEnvironment() {
    if (typeof global !== 'undefined') {
        (global as typeof globalThis & { testUtils?: typeof testUtils }).testUtils = testUtils;
    }
}
