import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MIME_TYPES, serveStaticFile, type CspMode } from './node-static.js';
import {
    addServerTiming,
    sendPlainError,
    toWebRequest,
    validateNodeRequest,
    writeWebResponse,
} from './node-http.js';
import { isPayloadTooLargeError } from '../../shared/utils/http-errors.js';

export { acceptedEncoding, parseRange, safeStaticPath } from './node-static.js';

export interface NodeAdapterOptions {
    port?: number;
    hostname?: string;
    rootDir?: string;
    compression?: boolean;
    staticDir?: string;
    serverDir?: string;
    debug?: boolean;
    maxBodySize?: number;
    allowedOrigins?: string[];
    trustSameSite?: boolean;
    exemptPaths?: string[];
    cspMode?: CspMode;
    trustProxy?: boolean;
    onRequest?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
}

const requestPathname = (req: IncomingMessage): string => {
    try {
        return new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
        return '/';
    }
};

// server module lives in build output (maybe outside the Vite root), so force Node's native ESM import
const nativeImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string
) => Promise<{ default: (request: Request) => Promise<Response> }>;

const serverModuleCache = new Map<
    string,
    Promise<{ default: (request: Request) => Promise<Response> }>
>();

const loadServerModule = (
    serverPath: string
): Promise<{ default: (request: Request) => Promise<Response> }> => {
    const cached = serverModuleCache.get(serverPath);
    if (cached) return cached;
    const pending = (async () => {
        try {
            return await nativeImport(pathToFileURL(serverPath).href);
        } catch (error) {
            const code = error && typeof error === 'object' && 'code' in error
                ? (error as { code?: unknown }).code
                : undefined;
            if (code !== 'ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING') throw error;
            // some VM runners drop the dynamic-import callback for Function code; require() still loads ESM (no TLA)
            return createRequire(import.meta.url)(serverPath) as {
                default: (request: Request) => Promise<Response>;
            };
        }
    })();
    serverModuleCache.set(serverPath, pending);
    void pending.catch(() => {
        if (serverModuleCache.get(serverPath) === pending) serverModuleCache.delete(serverPath);
    });
    return pending;
};

const handleSSR = async (
    req: IncomingMessage,
    res: ServerResponse,
    serverDir: string,
    debug: boolean,
    options: NodeAdapterOptions
): Promise<void> => {
    const serverPath = resolve(options.rootDir ?? process.cwd(), serverDir, 'index.js');
    const { default: handler } = await loadServerModule(serverPath);

    const maxBodySize = validateNodeRequest(req, res, options);
    if (maxBodySize === null) return;

    const request = toWebRequest(req, res, maxBodySize, options.trustProxy ?? false);
    const renderStart = performance.now();

    let response: Response;
    try {
        response = await handler(request);
        addServerTiming(response, performance.now() - renderStart);
    } catch (error) {
        if (isPayloadTooLargeError(error)) {
            sendPlainError(res, 413, 'Payload Too Large', options.cspMode);
            return;
        }
        throw error;
    }

    await writeWebResponse(req, res, response, { debug, cspMode: options.cspMode });
};

const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    options: NodeAdapterOptions
): Promise<void> => {
    const { staticDir = 'dist/client', serverDir = 'dist/rsc', debug = false } = options;

    debug && console.log('[Hedhop Node]', req.method, req.url);

    try {
        if (options.onRequest) {
            const handled = await options.onRequest(req, res);
            if (handled) return;
        }

        const pathname = requestPathname(req);
        const staticRoot = resolve(options.rootDir ?? process.cwd(), staticDir);
        const served = await serveStaticFile(staticRoot, pathname, req, res, options);
        if (served) return;

        const ext = extname(pathname).toLowerCase();
        if (ext && MIME_TYPES[ext]) {
            sendPlainError(res, 404, 'Not Found', options.cspMode);
            return;
        }

        await handleSSR(req, res, serverDir, debug, options);
    } catch (error) {
        debug && console.error('[Hedhop Node] Request:', error);

        if (!res.headersSent) {
            sendPlainError(res, 500, 'Internal Server Error', options.cspMode);
        } else {
            res.destroy();
        }
    }
};

const configureServerTimeouts = (server: Server): void => {
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;
    server.requestTimeout = 30_000;
    server.timeout = 30_000;
    server.maxHeadersCount = 100;
    server.maxRequestsPerSocket = 1_000;
};

const attachServerErrorHandlers = (server: Server, debug: boolean): void => {
    server.on('connection', (socket) => {
        socket.on('error', (error) => {
            debug && console.error('[Hedhop Node] socket error:', error.message);
        });
    });

    server.on('clientError', (_error, socket) => {
        if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
};

const installShutdownHandlers = (server: Server, debug: boolean): void => {
    const shutdown = () => {
        debug && console.log('[Hedhop Node] Shutting down...');
        server.close(() => {
            debug && console.log('[Hedhop Node] Closed');
            process.exit(0);
        });

        setTimeout(() => {
            debug && console.log('[Hedhop Node] Force shutdown');
            process.exit(1);
        }, 10_000).unref();
    };

    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
};

const listenServer = (server: Server, port: number, hostname: string): Promise<{ port: number; hostname: string }> =>
    new Promise<{ port: number; hostname: string }>((resolvePromise, reject) => {
        const errorHandler = (err: Error) => reject(err);
        server.once('error', errorHandler);

        server.listen(port, hostname, () => {
            server.removeListener('error', errorHandler);
            const address = server.address();
            const actualPort = typeof address === 'object' && address ? address.port : port;
            console.log(`Hedhop server listening on http://${hostname}:${actualPort}`);
            resolvePromise({ port: actualPort, hostname });
        });
    });

const closeServer = (server: Server): Promise<void> =>
    new Promise<void>((resolvePromise, reject) => {
        server.close((err) => {
            if (err) reject(err);
            else resolvePromise();
        });
    });

export const createNodeServer = (options: NodeAdapterOptions = {}) => {
    const {
        port = 7105,
        hostname = '127.0.0.1',
        compression = true,
        debug = false,
    } = options;

    const server = createServer((req, res) => {
        void handleRequest(req, res, { ...options, compression, debug });
    });

    configureServerTimeouts(server);
    attachServerErrorHandlers(server, debug);
    installShutdownHandlers(server, debug);

    return {
        server,
        listen: () => listenServer(server, port, hostname),
        close: () => closeServer(server),
    };
};

const isMainModule = (): boolean => {
    const entry = process.argv[1];
    if (!entry) return false;
    const current = pathToFileURL(resolve(entry)).href;
    const normalize = (value: string): string =>
        process.platform === 'win32' ? value.toLowerCase() : value;
    return normalize(import.meta.url) === normalize(current);
};

if (isMainModule()) {
    const port = parseInt(process.env.PORT || '7105', 10);
    const hostname = process.env.HOST || '127.0.0.1';
    const debug = process.env.DEBUG === 'true';

    const { listen } = createNodeServer({
        port,
        hostname,
        debug,
    });

    listen().catch((error) => {
        console.error('Failed to start server:', error);
        process.exit(1);
    });
}
