'use client';

import { type ReactNode } from 'react';
import { ErrorBoundary, type ErrFallback, type ErrProps } from './ErrorBoundary';
import { usePathname } from '../hooks/use-pathname';

export type RouteErrorBoundaryProps = {
    children: ReactNode;
    fallback?: ErrFallback;
    onError?: (error: Error, pathname: string) => void;
    extraKeys?: unknown[];
};

export const RouteErrorBoundary = ({ children, fallback, onError, extraKeys = [] }: RouteErrorBoundaryProps) => {
    const path = usePathname();
    return (
        <ErrorBoundary
            fallback={fallback ?? (({ error, reset }: ErrProps) => (
                <div role="alert">
                    <p>{process.env.NODE_ENV === 'development' ? error?.message : 'Page error'}</p>
                    <button onClick={reset}>Retry</button>
                </div>
            ))}
            onError={e => onError?.(e, path)}
            resetKeys={[path, ...extraKeys]}
        >
            {children}
        </ErrorBoundary>
    );
};
