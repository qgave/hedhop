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

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
    state: State = { caught: false, error: null, info: null, retries: 0 };

    static getDerivedStateFromError(error: Error): Partial<State> {
        return { caught: true, error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        this.setState({ info });
        this.props.onError?.(error, info);
    }

    componentDidUpdate(prev: ErrorBoundaryProps) {
        const { resetKeys } = this.props;
        if (!this.state.caught || !resetKeys) return;
        if (resetKeys.some((k, i) => k !== prev.resetKeys?.[i])) this.reset();
    }

    reset = () => this.setState(s => ({ caught: false, error: null, info: null, retries: s.retries + 1 }));

    render(): ReactNode {
        const { caught, error, info, retries } = this.state;
        const { fallback, children, maxRetries = 3 } = this.props;

        if (!caught) return children;
        if (retries > maxRetries) return <div data-error-boundary-exhausted>Too many errors.</div>;

        if (typeof fallback === 'function' && error) return fallback({ error, info: info ?? undefined, reset: this.reset });
        if (fallback !== undefined && typeof fallback !== 'function') return fallback;
        if (process.env.NODE_ENV !== 'development') return null;

        return (
            <div role="alert">
                <p>{error?.message}</p>
                <button onClick={this.reset}>Retry</button>
            </div>
        );
    }
}
