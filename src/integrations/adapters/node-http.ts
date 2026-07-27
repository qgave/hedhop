import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { validateRequestOrigin } from '../../security/csrf.js';
import {
    DEFAULT_CACHE_CONTROL,
    isUnsafeMethod,
    toWebHeaders,
} from './http.js';
import {
    cancelReader,
    destroyResponse,
    releaseReader,
    waitForDrain,
    writeResponseHeaders as writeCommonResponseHeaders,
} from './node-bridge.js';
import { applyNodeSecurity, type CspMode } from './node-static.js';

const DEFAULT_MAX_BODY_SIZE = 1024 * 1024;

interface RequestValidationOptions {
    maxBodySize?: number;
    allowedOrigins?: string[];
    trustSameSite?: boolean;
    exemptPaths?: string[];
    trustProxy?: boolean;
    cspMode?: CspMode;
}

interface RequestRejection {
    status: number;
    body: string;
}

interface ResponseWriteOptions {
    debug: boolean;
    cspMode?: CspMode;
}

class PayloadTooLargeError extends Error {
    constructor() {
        super('Payload too large');
        this.name = 'PayloadTooLargeError';
    }
}

export const sendPlainError = (
    res: ServerResponse,
    status: number,
    body: string,
    cspMode?: CspMode
): void => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    applyNodeSecurity(res, cspMode);
    res.end(body);
};

const limitedBody = (req: IncomingMessage, limit: number): ReadableStream<Uint8Array> => {
    const source = Readable.toWeb(req) as ReadableStream<Uint8Array>;
    let total = 0;

    return source.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
            total += chunk.byteLength;
            if (total > limit) {
                controller.error(new PayloadTooLargeError());
                return;
            }
            controller.enqueue(chunk);
        },
    }));
};

const requestRejection = (
    req: IncomingMessage,
    maxBodySize: number,
    options: RequestValidationOptions
): RequestRejection | null => {
    if (isUnsafeMethod(req.method)) {
        const url = new URL(req.url || '/', requestOrigin(req, options.trustProxy ?? false));
        const request = new Request(url, {
            method: req.method || 'GET',
            headers: toWebHeaders(req.headers),
        });
        if (!validateRequestOrigin(request, {
            requireOrigin: false,
            allowedOrigins: options.allowedOrigins,
            trustSameSite: options.trustSameSite,
            exemptPaths: options.exemptPaths,
        })) {
            return { status: 403, body: 'Forbidden' };
        }
    }

    const declaredLength = Number(req.headers['content-length'] || 0);
    if (declaredLength > maxBodySize) {
        return { status: 413, body: 'Payload Too Large' };
    }

    return null;
};

export const validateNodeRequest = (
    req: IncomingMessage,
    res: ServerResponse,
    options: RequestValidationOptions
): number | null => {
    const maxBodySize = options.maxBodySize ?? DEFAULT_MAX_BODY_SIZE;
    const rejection = requestRejection(req, maxBodySize, options);
    if (rejection) {
        sendPlainError(res, rejection.status, rejection.body, options.cspMode);
        return null;
    }

    return maxBodySize;
};

const requestOrigin = (req: IncomingMessage, trustProxy: boolean): string => {
    if (process.env.HEDHOP_ORIGIN) return process.env.HEDHOP_ORIGIN;
    const rawProto = trustProxy ? req.headers['x-forwarded-proto'] : undefined;
    const firstProto = Array.isArray(rawProto) ? rawProto[0] : rawProto;
    const proto = firstProto?.split(',')[0]?.trim().toLowerCase() === 'https' ? 'https' : 'http';
    return `${proto}://${req.headers.host || 'localhost'}`;
};

export const toWebRequest = (
    req: IncomingMessage,
    res: ServerResponse,
    maxBodySize: number,
    trustProxy: boolean
): Request => {
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    const url = new URL(req.url || '/', requestOrigin(req, trustProxy));

    const abortController = new AbortController();
    res.once('close', () => {
        if (!res.writableEnded) abortController.abort();
    });

    return new Request(url, {
        method: req.method,
        headers: toWebHeaders(req.headers),
        body: hasBody ? limitedBody(req, maxBodySize) : undefined,
        signal: abortController.signal,
        duplex: 'half',
    } as RequestInit & { duplex: 'half' });
};

const streamResponse = async (
    res: ServerResponse,
    body: ReadableStream<Uint8Array>,
    debug: boolean
): Promise<void> => {
    const reader = body.getReader();
    let clientClosed = false;
    const onClose = () => {
        if (res.writableEnded) return;
        clientClosed = true;
        void reader.cancel().catch(() => {});
    };
    res.once('close', onClose);

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done || clientClosed || res.destroyed) break;
            if (!res.write(value)) {
                const canContinue = await waitForDrain(res);
                if (!canContinue) {
                    clientClosed = true;
                    break;
                }
            }
        }

        if (clientClosed || res.destroyed) {
            await cancelReader(reader);
            destroyResponse(res);
            return;
        }
        res.end();
    } catch (error) {
        debug && console.error('[Hedhop Node] stream:', error);
        await cancelReader(reader);
        destroyResponse(res);
    } finally {
        res.off('close', onClose);
        releaseReader(reader);
    }
};

export const addServerTiming = (response: Response, durationMs: number): void => {
    if (response.headers.has('Server-Timing')) return;
    response.headers.set('Server-Timing', `rsc;desc="RSC + SSR";dur=${durationMs.toFixed(1)}`);
};

const applyDefaultCacheControl = (res: ServerResponse, response: Response): void => {
    if (response.headers.has('cache-control')) return;
    res.setHeader('Cache-Control', DEFAULT_CACHE_CONTROL);
};

const writeResponseHeaders = (res: ServerResponse, response: Response, cspMode?: CspMode): void => {
    writeCommonResponseHeaders(res, response);
    applyNodeSecurity(res, cspMode);
};

export const writeWebResponse = async (
    req: IncomingMessage,
    res: ServerResponse,
    response: Response,
    options: ResponseWriteOptions
): Promise<void> => {
    applyDefaultCacheControl(res, response);
    writeResponseHeaders(res, response, options.cspMode);

    if (req.method === 'HEAD' || !response.body) {
        if (response.body) await response.body.cancel().catch(() => {});
        res.end();
        return;
    }

    await streamResponse(res, response.body, options.debug);
};


