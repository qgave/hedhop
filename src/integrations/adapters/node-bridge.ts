import type { ServerResponse } from 'node:http';
import { getSetCookieHeaders } from './http.js';

export const waitForDrain = (res: ServerResponse): Promise<boolean> =>
    new Promise<boolean>((resolveDrain) => {
        if (res.destroyed || res.writableEnded) {
            resolveDrain(false);
            return;
        }
        const cleanup = () => {
            res.off('drain', onDrain);
            res.off('close', onClose);
            res.off('error', onError);
        };
        const onDrain = () => {
            cleanup();
            resolveDrain(true);
        };
        const onClose = () => {
            cleanup();
            resolveDrain(false);
        };
        const onError = () => {
            cleanup();
            resolveDrain(false);
        };
        res.once('drain', onDrain);
        res.once('close', onClose);
        res.once('error', onError);
    });

export const cancelReader = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
    await reader.cancel().catch(() => {});
};

export const releaseReader = (reader: ReadableStreamDefaultReader<Uint8Array>): void => {
    try {
        reader.releaseLock();
    } catch {
        // reader already released by cancel
    }
};

export const destroyResponse = (res: ServerResponse): void => {
    if (!res.destroyed) res.destroy();
};

export const writeResponseHeaders = (res: ServerResponse, response: Response): void => {
    res.statusCode = response.status;

    const cookies = getSetCookieHeaders(response.headers);
    response.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        res.setHeader(key, value);
    });

    if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
};
