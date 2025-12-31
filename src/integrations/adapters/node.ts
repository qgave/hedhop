import type { IncomingMessage, ServerResponse } from 'http';
import { createServer } from 'http';
import { stat, readFile } from 'fs/promises';
import { join, extname } from 'path';
import { pathToFileURL } from 'url';
import { createReadStream } from 'fs';
import { pipeline } from 'stream/promises';
import { createGzip, createBrotliCompress } from 'zlib';


export interface NodeAdapterOptions {
    port?: number;
    hostname?: string;
    compression?: boolean;
    staticDir?: string;
    serverDir?: string;
    debug?: boolean;
    onRequest?: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
}

const MIME_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.eot': 'application/vnd.ms-fontobject',
};

const COMPRESSIBLE_TYPES = [
    'text/',
    'application/javascript',
    'application/json',
    'image/svg+xml',
];

function getMimeType(filePath: string): string {
    const ext = extname(filePath).toLowerCase();
    return MIME_TYPES[ext] || 'application/octet-stream';
}

function shouldCompress(mimeType: string): boolean {
    return COMPRESSIBLE_TYPES.some((type) => mimeType.startsWith(type));
}

function getAcceptedEncoding(req: IncomingMessage): 'br' | 'gzip' | null {
    const acceptEncoding = req.headers['accept-encoding'] || '';

    if (acceptEncoding.includes('br')) return 'br';
    if (acceptEncoding.includes('gzip')) return 'gzip';
    return null;
}

let cachedCssLinks: string | null = null;

async function loadCssLinks(serverDir: string): Promise<string> {
    if (cachedCssLinks !== null) return cachedCssLinks;

    try {
        const manifestPath = join(process.cwd(), serverDir, '__vite_rsc_assets_manifest.js');
        const content = await readFile(manifestPath, 'utf-8');
        const match = content.match(/export default (\{[\s\S]*\})/)
        if (!match) {
            cachedCssLinks = '';
            return '';
        }

        const manifest = new Function(`return ${match[1]}`)();
        const cssFiles: string[] = [];

        if (manifest.serverResources) {
            for (const resource of Object.values(manifest.serverResources) as Array<{ css?: string[] }>) {
                if (resource.css) cssFiles.push(...resource.css);
            }
        }

        cachedCssLinks = cssFiles
            .map(css => `<link rel="stylesheet" href="${css}">`)
            .join('\n');
        return cachedCssLinks;
    } catch {
        cachedCssLinks = '';
        return '';
    }
}

function cssTransform(links: string): TransformStream<Uint8Array, Uint8Array> {
    let injected = false;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    return new TransformStream({
        transform(chunk, controller) {
            if (injected || !links) {
                controller.enqueue(chunk);
                return;
            }

            const text = decoder.decode(chunk, { stream: true });
            const headMatch = text.match(/<head[^>]*>/i);

            if (headMatch) {
                injected = true;
                const idx = text.indexOf(headMatch[0]) + headMatch[0].length;
                const modified = text.slice(0, idx) + '\n' + links + text.slice(idx);
                controller.enqueue(encoder.encode(modified));
            } else {
                controller.enqueue(chunk);
            }
        }
    });
}

async function serveStaticFile(
    filePath: string,
    req: IncomingMessage,
    res: ServerResponse,
    options: NodeAdapterOptions
): Promise<boolean> {
    try {
        const stats = await stat(filePath);

        if (!stats.isFile()) {
            return false;
        }

        const mimeType = getMimeType(filePath);
        const encoding = options.compression && shouldCompress(mimeType)
            ? getAcceptedEncoding(req)
            : null;


        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

        if (encoding) {
            res.setHeader('Content-Encoding', encoding);
            res.setHeader('Vary', 'Accept-Encoding');
        }

        const readStream = createReadStream(filePath);

        if (encoding === 'br') {
            await pipeline(readStream, createBrotliCompress(), res);
        } else if (encoding === 'gzip') {
            await pipeline(readStream, createGzip(), res);
        } else {
            await pipeline(readStream, res);
        }

        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return false;
        }
        throw error;
    }
}

async function handleSSR(
    req: IncomingMessage,
    res: ServerResponse,
    serverDir: string,
    debug: boolean
): Promise<void> {
    try {
        const serverPath = join(process.cwd(), serverDir, 'index.js');
        const { default: handler } = await import(pathToFileURL(serverPath).href);

        const url = new URL(req.url || '/', `http://${req.headers.host}`);
        const request = new Request(url, {
            method: req.method,
            headers: req.headers as HeadersInit,
        });
        const response = await handler(request);

        res.statusCode = response.status;
        response.headers.forEach((value: string, key: string) => {
            res.setHeader(key, value);
        });

        if (response.body) {
            const cssLinks = await loadCssLinks(serverDir);
            const transformedStream = cssLinks
                ? response.body.pipeThrough(cssTransform(cssLinks))
                : response.body;

            const reader = transformedStream.getReader();

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                res.write(value);
            }
        }

        res.end();
    } catch (error) {
        debug && console.error('[Hedhop Node] SSR:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`
            <!DOCTYPE html>
            <html>
                <head><title>500 - Internal Server Error</title></head>
                <body>
                    <h1>500 - Internal Server Error</h1>
                    <p>An error occurred while rendering the page.</p>
                    ${debug ? `<pre>${error}</pre>` : ''}
                </body>
            </html>
        `);
    }
}

async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    options: NodeAdapterOptions
): Promise<void> {
    const { staticDir = 'dist/client', serverDir = 'dist/rsc', debug = false } = options;
    const url = req.url || '/';

    debug && console.log('[Hedhop Node]', req.method, url);

    try {
        if (options.onRequest) {
            const handled = await options.onRequest(req, res);
            if (handled) return;
        }

        const staticPath = join(process.cwd(), staticDir, url);
        const served = await serveStaticFile(staticPath, req, res, options);

        if (served) {
            return;
        }

        const ext = extname(url).toLowerCase();
        if (ext && MIME_TYPES[ext]) {
            res.statusCode = 404;
            res.end('Not Found');
            return;
        }

        await handleSSR(req, res, serverDir, debug);
    } catch (error) {
        debug && console.error('[Hedhop Node] Request:', error);

        if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'text/plain');
            res.end('Internal Server Error');
        }
    }
}

export function createNodeServer(options: NodeAdapterOptions = {}) {
    const {
        port = 7105,
        hostname = '0.0.0.0',
        compression = true,
        debug = false,
    } = options;

    const server = createServer((req, res) => {
        handleRequest(req, res, { ...options, compression, debug });
    });

    const shutdown = () => {
        debug && console.log('[Hedhop Node] Shutting down...');
        server.close(() => {
            debug && console.log('[Hedhop Node] Closed');
            process.exit(0);
        });

        setTimeout(() => {
            debug && console.log('[Hedhop Node] Force shutdown');
            process.exit(1);
        }, 10_000);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);

    return {
        server,
        listen: () => {
            return new Promise<void>((resolve, reject) => {
                const errorHandler = (err: Error) => reject(err);
                server.once('error', errorHandler);

                server.listen(port, hostname, () => {
                    server.removeListener('error', errorHandler);
                    console.log(`🚀 Hedhop server listening on http://${hostname}:${port}`);
                    resolve();
                });
            });
        },
        close: () => {
            return new Promise<void>((resolve, reject) => {
                server.close((err) => {
                    if (err) reject(err);
                    else resolve();
                });
            });
        },
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const port = parseInt(process.env.PORT || '7105', 10);
    const hostname = process.env.HOST || '0.0.0.0';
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
