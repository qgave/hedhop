import {
    PREFETCH_MAX_CONCURRENT,
    PREFETCH_IDLE_TIMEOUT_MS,
    PREFETCH_QUEUE_TIMEOUT_MS,
    PREFETCH_FALLBACK_DELAY_MS,
    PREFETCH_OBSERVER_MARGIN,
    PREFETCH_HOVER_DELAY_MS,
    PREDICTOR_MAX_HISTORY,
    PREDICTOR_DEFAULT_LIMIT,
} from './constants.js';

export interface PrefetchOptions {
    enabled?: boolean;
    strategy?: 'idle' | 'visible' | 'hover' | 'all';
    maxConcurrent?: number;
    delay?: number;
    hoverDelay?: number;
    debug?: boolean;
}

export interface PrefetchTask {
    url: string;
    priority: number;
    strategy: string;
    timestamp: number;
}

export class PrefetchManager {
    private queue: PrefetchTask[] = [];
    private prefetched = new Set<string>();
    private inFlight = new Set<string>();
    private config: Required<PrefetchOptions>;
    private observer: IntersectionObserver | null = null;
    private hoverListeners = new Map<HTMLAnchorElement, { enter: () => void; leave: () => void }>();
    private hoverTimers = new Map<HTMLAnchorElement, ReturnType<typeof setTimeout>>();

    constructor(config: PrefetchOptions = {}) {
        this.config = {
            enabled: config.enabled ?? true,
            strategy: config.strategy ?? 'idle',
            maxConcurrent: config.maxConcurrent ?? PREFETCH_MAX_CONCURRENT,
            delay: config.delay ?? 0,
            hoverDelay: config.hoverDelay ?? PREFETCH_HOVER_DELAY_MS,
            debug: config.debug ?? false,
        };

        if (this.config.enabled && typeof window !== 'undefined') this.initialize();
    }

    private initialize(): void {
        if (this.config.strategy === 'visible' || this.config.strategy === 'all') {
            this.setupIntersectionObserver();
        }
        if (this.config.strategy === 'idle' || this.config.strategy === 'all') {
            this.setupIdlePrefetch();
        }
    }

    private setupIntersectionObserver(): void {
        if (!('IntersectionObserver' in window)) return;

        this.observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting) {
                        const href = (entry.target as HTMLAnchorElement).getAttribute('href');
                        if (href) this.prefetch(href, 5, 'visible');
                    }
                }
            },
            { rootMargin: PREFETCH_OBSERVER_MARGIN }
        );
    }

    private setupIdlePrefetch(): void {
        if (!('requestIdleCallback' in window)) return;
        requestIdleCallback(() => this.processPrefetchQueue(), { timeout: PREFETCH_IDLE_TIMEOUT_MS });
    }

    prefetch(url: string, priority: number = 0, strategy: string = 'manual'): void {
        if (this.prefetched.has(url) || this.inFlight.has(url)) return;

        this.queue.push({ url, priority, strategy, timestamp: Date.now() });
        this.queue.sort((a, b) => b.priority - a.priority);
        this.processPrefetchQueue();
    }

    private async processPrefetchQueue(): Promise<void> {
        while (this.queue.length > 0 && this.inFlight.size < this.config.maxConcurrent) {
            const task = this.queue.shift();
            if (!task || this.prefetched.has(task.url)) continue;

            this.inFlight.add(task.url);
            if (this.config.delay > 0) await new Promise(r => setTimeout(r, this.config.delay));
            await this.executePrefetch(task);
            this.inFlight.delete(task.url);
            this.prefetched.add(task.url);
        }

        if (this.queue.length > 0) {
            if ('requestIdleCallback' in window) {
                requestIdleCallback(() => this.processPrefetchQueue(), { timeout: PREFETCH_QUEUE_TIMEOUT_MS });
            } else {
                setTimeout(() => this.processPrefetchQueue(), PREFETCH_FALLBACK_DELAY_MS);
            }
        }
    }

    private async executePrefetch(task: PrefetchTask): Promise<void> {
        try {
            if ('HTMLLinkElement' in window) {
                const link = document.createElement('link');
                link.rel = 'prefetch';
                link.href = task.url;
                link.as = 'fetch';
                document.head.appendChild(link);
            } else {
                await fetch(task.url, { method: 'GET', credentials: 'same-origin' });
            }
        } catch (error) {
            if (this.config.debug) {
                console.warn('[Hedhop Prefetch] Failed to prefetch:', task.url, error);
            }
        }
    }

    observe(element: HTMLAnchorElement): void {
        if (this.observer) this.observer.observe(element);
        if (this.config.strategy === 'hover' || this.config.strategy === 'all') {
            const href = element.getAttribute('href');
            if (!href) return;

            const enter = () => {
                const timer = setTimeout(() => {
                    this.prefetch(href, 8, 'hover');
                }, this.config.hoverDelay);
                this.hoverTimers.set(element, timer);
            };

            const leave = () => {
                const timer = this.hoverTimers.get(element);
                if (timer) {
                    clearTimeout(timer);
                    this.hoverTimers.delete(element);
                }
            };

            element.addEventListener('mouseenter', enter);
            element.addEventListener('mouseleave', leave);
            this.hoverListeners.set(element, { enter, leave });
        }
    }

    unobserve(element: HTMLAnchorElement): void {
        if (this.observer) this.observer.unobserve(element);
        const listeners = this.hoverListeners.get(element);
        if (listeners) {
            element.removeEventListener('mouseenter', listeners.enter);
            element.removeEventListener('mouseleave', listeners.leave);
            this.hoverListeners.delete(element);
        }
        const timer = this.hoverTimers.get(element);
        if (timer) {
            clearTimeout(timer);
            this.hoverTimers.delete(element);
        }
    }

    getStats() {
        return {
            queued: this.queue.length,
            inFlight: this.inFlight.size,
            prefetched: this.prefetched.size,
            strategy: this.config.strategy,
        };
    }

    clear(): void {
        this.queue = [];
        this.prefetched.clear();
        this.inFlight.clear();
    }

    cleanup(): void {
        if (this.observer) {
            this.observer.disconnect();
            this.observer = null;
        }

        for (const [element, listeners] of this.hoverListeners) {
            element.removeEventListener('mouseenter', listeners.enter);
            element.removeEventListener('mouseleave', listeners.leave);
        }
        this.hoverListeners.clear();

        for (const timer of this.hoverTimers.values()) {
            clearTimeout(timer);
        }
        this.hoverTimers.clear();
        this.clear();
    }
}

export class RoutePredictor {
    private history: string[] = [];
    private patterns = new Map<string, Map<string, number>>();
    private maxHistory: number;

    constructor(maxHistory = PREDICTOR_MAX_HISTORY) {
        this.maxHistory = maxHistory;
    }

    record(from: string, to: string): void {
        this.history.push(to);
        if (this.history.length > this.maxHistory) this.history.shift();

        const existing = this.patterns.get(from) ?? new Map<string, number>();
        if (!this.patterns.has(from)) this.patterns.set(from, existing);
        existing.set(to, (existing.get(to) ?? 0) + 1);
    }

    predict(currentRoute: string, limit: number = PREDICTOR_DEFAULT_LIMIT): string[] {
        const patterns = this.patterns.get(currentRoute);
        if (!patterns) return [];
        return Array.from(patterns.entries()).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([route]) => route);
    }

    getStats() {
        return {
            historySize: this.history.length,
            patternsCount: this.patterns.size,
            totalTransitions: Array.from(this.patterns.values()).reduce((sum, map) => sum + map.size, 0),
        };
    }
}

let globalPrefetchManager: PrefetchManager | null = null;
let globalRoutePredictor: RoutePredictor | null = null;

export function getPrefetchManager(config?: PrefetchOptions): PrefetchManager {
    if (!globalPrefetchManager) globalPrefetchManager = new PrefetchManager(config);
    return globalPrefetchManager;
}

export function getRoutePredictor(): RoutePredictor {
    if (!globalRoutePredictor) globalRoutePredictor = new RoutePredictor();
    return globalRoutePredictor;
}

export function prefetch(url: string, priority?: number): void {
    getPrefetchManager().prefetch(url, priority);
}

export function predictAndPrefetch(currentRoute: string): void {
    const predictions = getRoutePredictor().predict(currentRoute);
    const manager = getPrefetchManager();
    for (let i = 0; i < predictions.length; i++) {
        manager.prefetch(predictions[i], 10 - i, 'predicted');
    }
}

export function resetPrefetchManager(): void {
    if (globalPrefetchManager) {
        globalPrefetchManager.cleanup();
        globalPrefetchManager = null;
    }
}

export function resetRoutePredictor(): void {
    globalRoutePredictor = null;
}
