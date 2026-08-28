import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { toWebHeaders } from './http.js';
import {
    cancelReader,
    destroyResponse,
    releaseReader,
    waitForDrain,
    writeResponseHeaders,
} from './node-bridge.js';

export const VERCEL_RUNTIME_MODULES = ['vercel-runtime', 'node-bridge', 'http'] as const;
export type VercelRequestHandler = (request: Request) => Promise<Response>;

interface StreamState {
    reader: ReadableStreamDefaultReader<Uint8Array> | null;
}

const writeChunk = async (res: ServerResponse, chunk: Uint8Array): Promise<boolean> => {
    if (res.destroyed || res.writableEnded) return false;
    if (res.write(chunk)) return true;
    return waitForDrain(res);
};

const requestUrl = (req: IncomingMessage): URL => {
    const forwardedProto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const proto = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : 'https';
    const host = req.headers?.['x-forwarded-host'] || req.headers?.host || 'localhost';
    return new URL(req.url || '/', proto + '://' + host);
};

const createRequest = (
    req: IncomingMessage,
    controller: AbortController
): { request: Request; method: string } => {
    const method = (req.method || 'GET').toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(requestUrl(req), {
        method,
        headers: toWebHeaders(req.headers),
        body: hasBody ? Readable.toWeb(req) : undefined,
        signal: controller.signal,
        duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    return { request, method };
};

const pumpBody = async (
    res: ServerResponse,
    response: Response,
    controller: AbortController,
    state: StreamState
): Promise<void> => {
    if (!response.body) {
        res.end();
        return;
    }
    const reader = response.body.getReader();
    state.reader = reader;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done || res.destroyed || controller.signal.aborted) break;
            const canContinue = await writeChunk(res, value);
            if (!canContinue) {
                controller.abort();
                await cancelReader(reader);
                destroyResponse(res);
                return;
            }
        }
        if (res.destroyed || controller.signal.aborted) {
            await cancelReader(reader);
            destroyResponse(res);
            return;
        }
        res.end();
    } finally {
        state.reader = null;
        releaseReader(reader);
    }
};

const respond = async (
    res: ServerResponse,
    response: Response,
    method: string,
    controller: AbortController,
    state: StreamState
): Promise<void> => {
    if (controller.signal.aborted || res.destroyed) {
        if (response.body) await response.body.cancel().catch(() => {});
        destroyResponse(res);
        return;
    }
    writeResponseHeaders(res, response);

    if (method === 'HEAD') {
        if (response.body) await response.body.cancel().catch(() => {});
        res.end();
        return;
    }
    await pumpBody(res, response, controller, state);
};

const writeError = (res: ServerResponse, error: unknown): void => {
    console.error('[Hedhop Vercel]', error);
    if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('content-type', 'text/plain; charset=utf-8');
        res.setHeader('cache-control', 'no-store');
        res.end('Internal Server Error');
    } else {
        destroyResponse(res);
    }
};

export const createVercelHandler = (handler: VercelRequestHandler) =>
    async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        const controller = new AbortController();
        const state: StreamState = { reader: null };
        const cancelActiveReader = () => {
            if (state.reader) void state.reader.cancel().catch(() => {});
        };
        const onAborted = () => {
            controller.abort();
            cancelActiveReader();
        };
        const onResClose = () => {
            if (!res.writableEnded) {
                controller.abort();
                cancelActiveReader();
            }
        };
        req.once?.('aborted', onAborted);
        res.once?.('close', onResClose);

        try {
            const { request, method } = createRequest(req, controller);
            const response = await handler(request);
            await respond(res, response, method, controller, state);
        } catch (error) {
            writeError(res, error);
        } finally {
            req.off?.('aborted', onAborted);
            res.off?.('close', onResClose);
        }
    };
