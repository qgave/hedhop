export const HMR_STATS_INTERVAL_MS = 10_000;
export const HMR_DEBOUNCE_MS = 50;
export const HMR_DEDUPE_THRESHOLD_MS = 10;

export const GRAPH_MAX_SIZE = 10_000;
export const GRAPH_EVICTION_RATIO = 0.1;
export const GRAPH_MAX_TRANSITIVE_DEPTH = 3;

export const PREFETCH_MAX_CONCURRENT = 3;
export const PREFETCH_IDLE_TIMEOUT_MS = 2_000;
export const PREFETCH_QUEUE_TIMEOUT_MS = 1_000;
export const PREFETCH_FALLBACK_DELAY_MS = 100;
export const PREFETCH_OBSERVER_MARGIN = '50px';
export const PREFETCH_HOVER_DELAY_MS = 100;

export const PREDICTOR_MAX_HISTORY = 50;
export const PREDICTOR_DEFAULT_LIMIT = 3;

export const SPLIT_MIN_CHUNK_SIZE = 20_000;
export const SPLIT_MAX_CHUNK_SIZE = 500_000;
export const SPLIT_MIN_SHARED_IMPORTERS = 2;

export const DEFAULT_IGNORE_PATTERNS: RegExp[] = [
    /node_modules/,
    /\.git/,
    /dist/,
    /build/,
];
