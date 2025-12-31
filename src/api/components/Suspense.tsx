import type { ReactNode, ReactElement } from 'react';
import { Suspense } from 'react';

import type { ElementType, HTMLAttributes } from 'react';

export type StreamBoundaryProps = HTMLAttributes<HTMLElement> & {
    children: ReactNode;
    fallback?: ReactElement | null;
    stream?: string;
    priority?: 'eager' | 'high' | 'normal' | 'low';
    as?: ElementType;
};

export function StreamBoundary({ children, fallback, stream, priority = 'normal', as: Component = 'div', ...props }: StreamBoundaryProps) {
    if (stream || priority !== 'normal') {
        return (
            <Component data-stream-boundary={stream} data-hydrate-priority={priority} style={{ display: 'contents' }} {...props}>
                <Suspense fallback={fallback ?? null}>{children}</Suspense>
            </Component>
        );
    }
    return <Suspense fallback={fallback ?? null}>{children}</Suspense>;
}
