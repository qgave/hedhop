import { readErrorDigest } from '../../shared/utils/error-digest';
import type {
    HydrationErrorDetail,
    HydrationErrorKind,
    ReactErrorInfo,
} from './types';

const describeHydrationError = (error: unknown): Pick<HydrationErrorDetail, 'name' | 'message' | 'stack'> => {
    if (error instanceof Error) {
        return {
            name: error.name,
            message: error.message,
            ...(error.stack ? { stack: error.stack } : {}),
        };
    }
    return { message: typeof error === 'string' ? error : 'Unknown error' };
};

/** @internal */
export const buildHydrationErrorDetail = (
    kind: HydrationErrorKind,
    error: unknown,
    errorInfo: ReactErrorInfo | undefined,
    dev = false
): HydrationErrorDetail => {
    const digest = readErrorDigest(error);
    const base: HydrationErrorDetail = {
        kind,
        code: digest ? 'HYDRATION_ERROR_DIGEST' : 'HYDRATION_ERROR',
        ...(digest ? { digest } : {}),
    };
    if (!dev) return base;
    return {
        ...base,
        ...describeHydrationError(error),
        ...(errorInfo?.componentStack ? { componentStack: errorInfo.componentStack } : {}),
    };
};

const HYDRATION_ERROR_LABELS: Record<HydrationErrorKind, string> = {
    recoverable: 'Recoverable hydration error',
    caught: 'Caught hydration error',
    uncaught: 'Uncaught hydration error',
    failed: 'Hydration failed',
};

export interface ReportHydrationErrorOptions {
    dev?: boolean;
    target?: Pick<Window, 'dispatchEvent'>;
}

export const reportHydrationError = (
    kind: HydrationErrorKind,
    error: unknown,
    errorInfo?: ReactErrorInfo,
    options: ReportHydrationErrorOptions = {}
): void => {
    const dev = options.dev ?? false;
    const detail = buildHydrationErrorDetail(kind, error, errorInfo, dev);
    const target = options.target ?? (typeof window !== 'undefined' ? window : undefined);
    if (target && typeof CustomEvent === 'function') {
        try {
            target.dispatchEvent(new CustomEvent<HydrationErrorDetail>('hedhop:hydration-error', { detail }));
        } catch { }
    }
    if (dev) {
        console.warn(`[Hedhop] ${HYDRATION_ERROR_LABELS[kind]}:`, error, errorInfo);
    }
};

export interface RootErrorOptions {
    onRecoverableError: (error: unknown, errorInfo: ReactErrorInfo) => void;
    onCaughtError: (error: unknown, errorInfo: ReactErrorInfo) => void;
    onUncaughtError: (error: unknown, errorInfo: ReactErrorInfo) => void;
}

export const createRootErrorOptions = (
    dev: boolean,
    target?: Pick<Window, 'dispatchEvent'>
): RootErrorOptions => ({
    onRecoverableError: (error: unknown, errorInfo: ReactErrorInfo) =>
        reportHydrationError('recoverable', error, errorInfo, { dev, target }),
    onCaughtError: (error: unknown, errorInfo: ReactErrorInfo) =>
        reportHydrationError('caught', error, errorInfo, { dev, target }),
    onUncaughtError: (error: unknown, errorInfo: ReactErrorInfo) =>
        reportHydrationError('uncaught', error, errorInfo, { dev, target }),
});
