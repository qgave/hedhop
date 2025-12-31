import { lazy } from '../core/lazy';

declare const __HEDHOP_DEBUG__: boolean | undefined;
const DEBUG = typeof __HEDHOP_DEBUG__ !== 'undefined' && __HEDHOP_DEBUG__;

export type NavState =
    | 'IDLE'
    | 'PREFETCHING'
    | 'NAVIGATING'
    | 'RENDERING'
    | 'STREAMING'
    | 'COMPLETE'
    | 'ERROR';

export type NavEvent =
    | 'PREFETCH'
    | 'NAVIGATE'
    | 'FETCH_DONE'
    | 'RENDER_START'
    | 'STREAM_CHUNK'
    | 'STREAM_DONE'
    | 'COMPLETE'
    | 'ERROR'
    | 'CANCEL'
    | 'RESET';

export interface NavContext {
    pathname: string;
    startTime: number;
    error?: Error;
    chunksReceived: number;
}

export type NavStateListener = (
    newState: NavState,
    prevState: NavState,
    event: NavEvent,
    context: NavContext
) => void;

type Transitions = Record<NavState, Partial<Record<NavEvent, NavState>>>;

const TRANSITIONS: Transitions = {
    IDLE: {
        PREFETCH: 'PREFETCHING',
        NAVIGATE: 'NAVIGATING',
    },
    PREFETCHING: {
        COMPLETE: 'IDLE',
        NAVIGATE: 'NAVIGATING',
        ERROR: 'IDLE',
        CANCEL: 'IDLE',
    },
    NAVIGATING: {
        FETCH_DONE: 'RENDERING',
        ERROR: 'ERROR',
        CANCEL: 'IDLE',
    },
    RENDERING: {
        RENDER_START: 'STREAMING',
        COMPLETE: 'COMPLETE',
        ERROR: 'ERROR',
    },
    STREAMING: {
        STREAM_CHUNK: 'STREAMING',
        STREAM_DONE: 'COMPLETE',
        COMPLETE: 'COMPLETE',
        ERROR: 'ERROR',
    },
    COMPLETE: {
        NAVIGATE: 'NAVIGATING',
        PREFETCH: 'PREFETCHING',
        RESET: 'IDLE',
    },
    ERROR: {
        NAVIGATE: 'NAVIGATING',
        RESET: 'IDLE',
    },
};

export class NavigationFSM {
    private state: NavState = 'IDLE';
    private readonly listeners = new Set<NavStateListener>();
    private context: NavContext;
    private readonly debug: boolean;

    constructor(options: { debug?: boolean } = {}) {
        this.debug = !!options.debug;
        this.context = this.createContext();
    }

    get current(): NavState {
        return this.state;
    }

    getContext(): Readonly<NavContext> {
        return this.context;
    }

    can(event: NavEvent): boolean {
        return !!TRANSITIONS[this.state][event];
    }

    send(event: NavEvent, contextUpdate?: Partial<NavContext>): boolean {
        const nextState = TRANSITIONS[this.state][event];

        if (!nextState) {
            if (this.debug) console.warn(`[NavFSM] Invalid: ${this.state} + ${event}`);
            return false;
        }

        const prevState = this.state;
        this.state = nextState;

        if (contextUpdate) Object.assign(this.context, contextUpdate);

        switch (event) {
            case 'NAVIGATE':
                this.context.startTime = performance.now();
                this.context.chunksReceived = 0;
                break;
            case 'STREAM_CHUNK':
                this.context.chunksReceived++;
                break;
            case 'RESET':
                this.context = this.createContext();
                break;
        }

        if (this.debug) {
            const ms = (performance.now() - this.context.startTime).toFixed(1);
            console.log(`[NavFSM] ${prevState} -> ${nextState} via ${event} (${ms}ms)`);
        }

        for (const listener of this.listeners) {
            try {
                listener(nextState, prevState, event, this.context);
            } catch (e) {
                console.error('[NavFSM] Listener error:', e);
            }
        }

        return true;
    }

    subscribe(listener: NavStateListener): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    isNavigating(): boolean {
        return this.state === 'NAVIGATING' || this.state === 'RENDERING' || this.state === 'STREAMING';
    }

    getDuration(): number {
        return (this.state === 'COMPLETE' || this.state === 'ERROR')
            ? performance.now() - this.context.startTime
            : 0;
    }

    private createContext(): NavContext {
        return { pathname: '', startTime: 0, chunksReceived: 0 };
    }
}

export const getNavigationFSM = lazy(() => new NavigationFSM({ debug: DEBUG }));
