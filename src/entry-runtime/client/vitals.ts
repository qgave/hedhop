import type { Metric } from '../../monitoring/vitals';

export const registerVitals = (
    dev: boolean,
    subscribe: (callback: (metric: Metric) => void) => void
): void => {
    subscribe((metric) => {
        if (dev) {
            console.log(`[Hedhop] ${metric.name}: ${metric.value.toFixed(2)}ms (${metric.rating})`);
        }
        if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
            try {
                window.dispatchEvent(new CustomEvent('hedhop:vitals', { detail: metric }));
            } catch { }
        }
    });
};
