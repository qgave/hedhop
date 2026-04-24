'use client';

import { Component } from 'react';
import type { ReactNode, ErrorInfo } from 'react';

export type ErrProps = { error: Error; info?: ErrorInfo; reset: () => void };
export type ErrFallback = ReactNode | ((p: ErrProps) => ReactNode);

export type ErrorBoundaryProps = {
    children: ReactNode;
    fallback?: ErrFallback;
    onError?: (error: Error, info: ErrorInfo) => void;
    resetKeys?: unknown[];
    maxRetries?: number;
};

type State = { caught: boolean; error: Error | null; info: ErrorInfo | null; retries: number };

const normalizeError = (error: unknown): Error => {
    if (error instanceof Error) return error;
    if (typeof error === 'string') return new Error(error);
    if (error !== null && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
        const normalized = new Error(error.message);
        if ('stack' in error && typeof error.stack === 'string') normalized.stack = error.stack;
        return normalized;
    }
    return new Error(error === undefined || error === null ? 'Unknown error' : String(error));
};

const haveResetKeysChanged = (prev: unknown[] | undefined, next: unknown[]): boolean => {
    if (!prev || prev.length !== next.length) return true;
    return next.some((key, index) => key !== prev[index]);
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
    state: State = { caught: false, error: null, info: null, retries: 0 };

    static getDerivedStateFromError(error: unknown): Partial<State> {
        return { caught: true, error: normalizeError(error) };
    }

    componentDidCatch(error: unknown, info: ErrorInfo) {
        const normalized = normalizeError(error);
        this.setState({ error: normalized, info });
        this.props.onError?.(normalized, info);
    }

    componentDidUpdate(prev: ErrorBoundaryProps) {
        const { resetKeys } = this.props;
        if (!this.state.caught || !resetKeys) return;
        if (haveResetKeysChanged(prev.resetKeys, resetKeys)) this.resetFromKeys();
    }

    reset = () => this.setState(s => ({ caught: false, error: null, info: null, retries: s.retries + 1 }));

    resetFromKeys = () => this.setState({ caught: false, error: null, info: null, retries: 0 });

    render(): ReactNode {
        const { caught, error, info, retries } = this.state;
        const { fallback, children, maxRetries = 3 } = this.props;

        if (!caught) return children;
        if (retries > maxRetries) return <div role="alert">Too many errors.</div>;

        const actualError = error ?? normalizeError(error);
        if (typeof fallback === 'function') {
            return fallback({ error: actualError, info: info ?? undefined, reset: this.reset });
        }
        if (fallback !== undefined) return fallback;
        if (process.env.NODE_ENV !== 'development') return null;

        return (
            <div role="alert">
                <p>{actualError.message}</p>
                <button onClick={this.reset}>Retry</button>
            </div>
        );
    }
}
