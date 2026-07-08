import type { ReactNode } from 'react';
import type { ReactFormState } from 'react-dom/client';
import type { PageParams } from '../../types/page';

export interface InitialRscPayload {
    root: ReactNode;
    formState?: ReactFormState;
    finalHref?: string;
    params?: PageParams;
}

export type ResolvedInitialRscPayload = InitialRscPayload & { finalHref: string };

export interface ActionPayload {
    root: ReactNode;
    returnValue?: { ok: boolean; data: unknown };
}

export type HydrationErrorKind = 'recoverable' | 'caught' | 'uncaught' | 'failed';

export interface HydrationErrorDetail {
    kind: HydrationErrorKind;
    code: string;
    digest?: string;
    name?: string;
    message?: string;
    stack?: string;
    componentStack?: string;
}

export interface ReactErrorInfo {
    componentStack?: string;
}
