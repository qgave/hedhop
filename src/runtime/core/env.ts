declare const EdgeRuntime: string | undefined;
declare const Deno: { version: { deno: string } } | undefined;
declare global {
    interface GlobalThis {
        WebSocketPair?: unknown;
    }
}

export type Runtime = 'node' | 'edge-light' | 'workerd' | 'deno' | 'browser' | 'unknown';

export function detectRuntime(): Runtime {
    if (typeof window !== 'undefined') return 'browser';
    if (typeof globalThis.caches !== 'undefined' && typeof (globalThis as GlobalThis).WebSocketPair !== 'undefined') return 'workerd';
    if (typeof EdgeRuntime === 'string') return 'edge-light';
    if (typeof Deno !== 'undefined') return 'deno';
    if (typeof process !== 'undefined' && process.versions?.node) return 'node';
    return 'unknown';
}

export function isEdgeRuntime(): boolean {
    const runtime = detectRuntime();
    return runtime === 'edge-light' || runtime === 'workerd';
}

export function isNodeRuntime(): boolean {
    return detectRuntime() === 'node';
}

export function hasNodeAPI(api: string): boolean {
    if (!isNodeRuntime()) return false;
    try {
        require.resolve(api);
        return true;
    } catch {
        return false;
    }
}

export function warnIfEdgeIncompatible(feature: string, reason: string): void {
    if (isEdgeRuntime()) {
        console.warn(`[Hedhop] Warning: "${feature}" is not compatible with edge runtimes. ${reason}`);
    }
}
