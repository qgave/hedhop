interface HydrationPerformance {
    now: () => number;
    getEntriesByType?: (type: string) => PerformanceEntryList;
}

export const logHydrationComplete = (
    startTime: number,
    ssrFailed: boolean,
    dev: boolean,
    perf: HydrationPerformance = performance
): void => {
    if (!dev) return;
    const mode = ssrFailed ? 'client render' : 'hydration';
    console.log(`[Hedhop] ${mode} completed in ${(perf.now() - startTime).toFixed(2)}ms`);
    console.log('[Hedhop] Hydration successful');
    if (!perf.getEntriesByType) return;
    const nav = perf.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    if (nav) console.log(`[Hedhop] TTI: ${(nav.domInteractive - nav.fetchStart).toFixed(2)}ms`);
};
