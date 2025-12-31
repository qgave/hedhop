'use client';

import { Suspense, type ReactNode } from 'react';
import { ErrorBoundary, type ErrProps, type ErrFallback } from './ErrorBoundary';

export type AsyncErrorBoundaryProps = {
    children: ReactNode;
    fallback?: ErrFallback;
    loader?: ReactNode;
    onError?: (error: Error) => void;
    resetKeys?: unknown[];
};

export function AsyncErrorBoundary({ children, fallback, loader, onError, resetKeys }: AsyncErrorBoundaryProps) {
    return (
        <ErrorBoundary fallback={fallback} onError={onError} resetKeys={resetKeys}>
            <Suspense fallback={loader ?? <span aria-busy aria-label="Loading" />}>{children}</Suspense>
        </ErrorBoundary>
    );
}
