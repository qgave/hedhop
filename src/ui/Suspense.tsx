import type { ReactNode, ReactElement } from 'react';
import { Suspense } from 'react';

import type { ElementType, HTMLAttributes } from 'react';

export type StreamBoundaryProps = HTMLAttributes<HTMLElement> & {
    children: ReactNode;
    fallback?: ReactElement | null;
    as?: ElementType;
};

export const StreamBoundary = ({ children, fallback, as, style, ...props }: StreamBoundaryProps) => {
    const Component = as ?? 'div'
    const needsWrapper = as !== undefined ||
        style !== undefined ||
        Object.keys(props).length > 0

    if (needsWrapper) {
        return (
            <Component style={{ ...style, display: 'contents' }} {...props}>
                <Suspense fallback={fallback ?? null}>{children}</Suspense>
            </Component>
        );
    }
    return <Suspense fallback={fallback ?? null}>{children}</Suspense>;
};
