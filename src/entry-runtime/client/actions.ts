import type { Root } from 'react-dom/client';
import { sanitizeRedirectTarget } from '../../navigation/url';
import type { ActionPayload } from './types';

type RedirectLocation = Pick<Location, 'href' | 'origin'>;

type EncodeReply = (
    args: unknown[],
    options: { temporaryReferences?: unknown }
) => Promise<string | FormData>;

type CreateFromReadableStream = <T>(
    stream: ReadableStream<Uint8Array>,
    options?: { temporaryReferences?: unknown }
) => Promise<T>;

type ServerCallback = (id: string, args: unknown[]) => Promise<unknown>;

/** @internal */
export const createActionUrl = (location: Pick<Location, 'href'>): URL => {
    const url = new URL(location.href);
    url.pathname = `${url.pathname.replace(/\.rsc$/, '')}.rsc`;
    return url;
};

/** @internal */
export const followActionRedirect = async (
    response: Response,
    navigate: (href: string) => Promise<void>,
    location: RedirectLocation = window.location
): Promise<boolean> => {
    const redirectHeader = response.headers.get('X-Hedhop-Redirect');
    if (!redirectHeader) return false;
    const target = sanitizeRedirectTarget(redirectHeader, location);
    if (!target) throw new Error(`Unsafe server action redirect: ${redirectHeader}`);
    await navigate(target);
    return true;
};

const normalizeActionError = (error: unknown): Error => {
    if (error instanceof Error) return error;
    if (typeof error === 'string') return new Error(error);
    if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
        return new Error(String(error));
    }
    if (error && typeof error === 'object') {
        try {
            const record = error as { name?: unknown; message?: unknown };
            const message = typeof record.message === 'string' && record.message
                ? record.message
                : 'Server action failed';
            const normalized = new Error(message);
            if (typeof record.name === 'string' && record.name) normalized.name = record.name;
            return normalized;
        } catch {
            return new Error('Server action failed');
        }
    }
    return new Error('Server action failed');
};

const cancelResponseBody = async (response: Response): Promise<void> => {
    if (!response.body) return;
    try {
        await response.body.cancel();
    } catch {
        // The body may already be locked or consumed; nothing left to release.
    }
};

/** @internal */
export const applyActionPayload = (
    payload: ActionPayload,
    getRoot: () => Root | null,
    startTransition: (callback: () => void) => void
): unknown => {
    if (payload.root) {
        const root = getRoot();
        if (root) startTransition(() => root.render(payload.root));
    }
    if (!payload.returnValue) return undefined;
    if (!payload.returnValue.ok) throw normalizeActionError(payload.returnValue.data);
    return payload.returnValue.data;
};

export interface HandleActionResponseDeps {
    createFromReadableStream: CreateFromReadableStream;
    navigate: (href: string) => Promise<void>;
    getReactRoot: () => Root | null;
    startTransition: (callback: () => void) => void;
    location?: RedirectLocation;
    isCurrent?: () => boolean;
}

/** @internal */
export const handleActionResponse = async (
    response: Response,
    temporaryReferences: unknown,
    deps: HandleActionResponseDeps
): Promise<unknown> => {
    if (deps.isCurrent && !deps.isCurrent()) {
        await cancelResponseBody(response);
        return undefined;
    }
    try {
        if (await followActionRedirect(response, deps.navigate, deps.location)) {
            await cancelResponseBody(response);
            return undefined;
        }
    } catch (error) {
        await cancelResponseBody(response);
        throw error;
    }
    const isRscPayload = (response.headers.get('content-type') ?? '').includes('text/x-component');
    if (isRscPayload && response.body) {
        let payload: ActionPayload;
        try {
            payload = await deps.createFromReadableStream<ActionPayload>(response.body, {
                temporaryReferences,
            });
        } catch (error) {
            await cancelResponseBody(response);
            throw error;
        }
        if (deps.isCurrent && !deps.isCurrent()) {
            await cancelResponseBody(response);
            return undefined;
        }
        return applyActionPayload(payload, deps.getReactRoot, deps.startTransition);
    }
    if (!response.ok) {
        await cancelResponseBody(response);
        throw new Error(`Server action failed: ${response.status}`);
    }
    await cancelResponseBody(response);
    return undefined;
};

export interface RegisterServerActionsDeps extends HandleActionResponseDeps {
    setServerCallback: (callback: ServerCallback) => void;
    encodeReply: EncodeReply;
    createTemporaryReferenceSet: () => unknown;
    fetch?: typeof fetch;
}

export const registerServerActions = (deps: RegisterServerActionsDeps): void => {
    let latestAction = 0;
    deps.setServerCallback(async (id, args) => {
        const actionToken = ++latestAction;
        const temporaryReferences = deps.createTemporaryReferenceSet();
        const location = deps.location ?? window.location;
        const url = createActionUrl(location);
        const body = await deps.encodeReply(args, { temporaryReferences });
        const response = await (deps.fetch ?? fetch)(url, {
            method: 'POST',
            headers: {
                'x-rsc-action': id,
                'accept': 'text/x-component',
            },
            body,
        });
        if (actionToken !== latestAction) {
            await cancelResponseBody(response);
            return undefined;
        }
        return handleActionResponse(response, temporaryReferences, {
            ...deps,
            isCurrent: () => actionToken === latestAction,
        });
    });
};
