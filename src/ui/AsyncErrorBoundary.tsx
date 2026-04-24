'use client';

import { Suspense, type ReactNode } from 'react';
import { ErrorBoundary, type ErrFallback } from './ErrorBoundary';

export type AsyncErrorBoundaryProps = {
    children: ReactNode;
    fallback?: ErrFallback;
    loader?: ReactNode;
    onError?: (error: Error) => void;
    resetKeys?: unknown[];
    maxRetries?: number;
};

export const AsyncErrorBoundary = ({
    children,
    fallback,
    loader,
    onError,
    resetKeys,
    maxRetries,
}: AsyncErrorBoundaryProps) => {
    return (
        <ErrorBoundary fallback={fallback} onError={onError} resetKeys={resetKeys} maxRetries={maxRetries}>
            <Suspense fallback={loader ?? <span aria-busy aria-label="Loading" />}>{children}</Suspense>
        </ErrorBoundary>
    );
};
