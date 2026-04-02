'use client'

const scrollPositions = new Map<string, number>();

/** @internal */
export const prefersReducedMotion = (): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
};

export const saveScroll = (key: string): void => {
    const value = window.scrollY;
    scrollPositions.set(key, value);
    try {
        sessionStorage.setItem(`hedhop:scroll:${key}`, String(value));
    } catch {
        // ignore storage failures
    }
};

/** @internal */
export const readScroll = (key: string): number => {
    const fromMemory = scrollPositions.get(key);
    if (fromMemory !== undefined) return fromMemory;
    try {
        const stored = sessionStorage.getItem(`hedhop:scroll:${key}`);
        return stored ? Number(stored) : 0;
    } catch {
        return 0;
    }
};

const scrollWindowTo = (top: number): void => {
    if (prefersReducedMotion()) {
        window.scrollTo({ top, left: 0, behavior: 'instant' });
    } else {
        window.scrollTo(0, top);
    }
};

export const scrollWindowToTop = (): void => {
    scrollWindowTo(0);
};

export const restoreScroll = (key: string, immediate = false): void => {
    const position = readScroll(key);
    const scroll = (): void => {
        scrollWindowTo(position);
    };
    if (immediate) {
        scroll();
    } else {
        requestAnimationFrame(scroll);
    }
};

export const scrollToHash = (hash: string): void => {
    if (!hash || hash === '#') return;
    requestAnimationFrame(() => {
        const rawId = hash.startsWith('#') ? hash.slice(1) : hash;
        let id = rawId;
        try {
            id = decodeURIComponent(rawId);
        } catch {
            id = rawId;
        }
        const element = document.getElementById(id) ?? document.getElementById(rawId);
        const behavior = prefersReducedMotion() ? 'instant' : 'auto';
        element?.scrollIntoView({ block: 'start', behavior });
    });
};
