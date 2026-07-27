import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Stats } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGzip, createBrotliCompress } from 'node:zlib';
import { getSecurityHeaders, hstsForEnv, type SecurityHeadersOptions } from '../../security/headers.js';
import {
    IMMUTABLE_ASSET_CACHE_CONTROL,
    isHashedAssetPath,
} from './http.js';

export const MIME_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.eot': 'application/vnd.ms-fontobject',
};

const COMPRESSIBLE_TYPES = [
    'text/',
    'application/javascript',
    'application/json',
    'application/xml',
    'image/svg+xml',
];

const DOTFILE_ALLOWLIST = new Set(['/.well-known']);

export type CspMode = NonNullable<SecurityHeadersOptions['cspMode']>;

export interface StaticOptions {
    compression?: boolean;
    cspMode?: CspMode;
}

export const applyNodeSecurity = (res: ServerResponse, cspMode?: CspMode): void => {
    const hasCsp = res.hasHeader('Content-Security-Policy') || res.hasHeader('Content-Security-Policy-Report-Only');
    const effectiveCspMode = cspMode === 'off' || hasCsp ? 'off' : cspMode;
    for (const [key, value] of Object.entries(getSecurityHeaders({ hsts: hstsForEnv(), cspMode: effectiveCspMode }))) {
        if (!res.hasHeader(key)) res.setHeader(key, value);
    }
};

const getMimeType = (filePath: string): string => MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';

const shouldCompress = (mimeType: string): boolean => COMPRESSIBLE_TYPES.some((type) => mimeType.startsWith(type));

export const acceptedEncoding = (req: IncomingMessage): 'br' | 'gzip' | null => {
    const header = String(req.headers['accept-encoding'] || '');
    let br = 0;
    let gzip = 0;

    for (const part of header.split(',')) {
        const [name, ...params] = part.trim().split(';');
        const encoding = name.trim().toLowerCase();
        const q = params
            .map((p) => p.trim())
            .find((p) => p.startsWith('q='));
        const quality = q ? Number(q.slice(2)) : 1;
        if (!Number.isFinite(quality) || quality <= 0) continue;
        if (encoding === 'br') br = Math.max(br, quality);
        if (encoding === 'gzip') gzip = Math.max(gzip, quality);
    }

    if (br > 0 && br >= gzip) return 'br';
    if (gzip > 0) return 'gzip';
    return null;
};

export const safeStaticPath = (root: string, pathname: string): string | null => {
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return null;
    }

    if (decoded.includes('\0') || decoded.includes('\\')) return null;

    const segments = decoded.split('/').filter(Boolean);
    for (const segment of segments) {
        if (segment === '..') return null;
        if (segment.startsWith('.') && !DOTFILE_ALLOWLIST.has('/' + segments[0])) {
            return null;
        }
    }

    const target = resolve(root, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
    if (target !== root && !target.startsWith(root + sep)) return null;
    return target;
};

export const parseRange = (header: string, size: number): { start: number; end: number } | null => {
    if (!Number.isFinite(size) || size <= 0) return null;
    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match) return null;
    const [, rawStart, rawEnd] = match;

    if (!rawStart && !rawEnd) return null;
    if (!rawStart) {
        const suffix = Number(rawEnd);
        if (!Number.isFinite(suffix) || suffix <= 0) return null;
        return { start: Math.max(0, size - suffix), end: size - 1 };
    }

    const start = Number(rawStart);
    const end = rawEnd ? Number(rawEnd) : size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
    return { start, end: Math.min(end, size - 1) };
};

interface StaticFile {
    info: string;
    stats: Stats;
    mimeType: string;
    etag: string;
    lastModified: string;
    cacheControl: string;
}

const resolveStaticFile = async (root: string, pathname: string): Promise<StaticFile | null> => {
    const realRoot = await realpath(root).catch(() => root);
    const target = safeStaticPath(realRoot, pathname);
    if (!target) return null;

    try {
        const info = await realpath(target).catch(() => target);
        if (info !== realRoot && !info.startsWith(realRoot + sep)) return null;

        const stats = await stat(info);
        if (!stats.isFile()) return null;

        const mimeType = getMimeType(info);
        if (!Object.values(MIME_TYPES).includes(mimeType)) return null;

        return {
            info,
            stats,
            mimeType,
            etag: `W/"${stats.size}-${Math.floor(stats.mtimeMs)}"`,
            lastModified: stats.mtime.toUTCString(),
            cacheControl: isHashedAssetPath(pathname)
                ? IMMUTABLE_ASSET_CACHE_CONTROL
                : 'no-cache',
        };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
};

const writeStaticHeaders = (res: ServerResponse, file: StaticFile, cspMode?: CspMode): void => {
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    applyNodeSecurity(res, cspMode);
    res.setHeader('Cache-Control', file.cacheControl);
    res.setHeader('ETag', file.etag);
    res.setHeader('Last-Modified', file.lastModified);
    res.setHeader('Vary', 'Accept-Encoding');
};

const normalizeEtag = (value: string): string => value.trim().replace(/^W\//, '');

const etagMatches = (header: string | string[], etag: string): boolean => {
    const raw = Array.isArray(header) ? header.join(',') : header;
    if (raw.trim() === '*') return true;
    return raw.split(',').some((candidate) => normalizeEtag(candidate) === normalizeEtag(etag));
};

const isNotModified = (req: IncomingMessage, file: StaticFile): boolean => {
    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch) return etagMatches(ifNoneMatch, file.etag);

    const ifModifiedSince = req.headers['if-modified-since'];
    if (typeof ifModifiedSince === 'string') {
        const since = Date.parse(ifModifiedSince);
        if (!Number.isNaN(since)) {
            return Math.floor(file.stats.mtimeMs / 1000) <= Math.floor(since / 1000);
        }
    }
    return false;
};

const serveStaticRange = async (
    req: IncomingMessage,
    res: ServerResponse,
    file: StaticFile,
    rangeHeader: string
): Promise<void> => {
    const range = parseRange(rangeHeader, file.stats.size);
    if (!range) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${file.stats.size}`);
        res.end();
        return;
    }

    res.statusCode = 206;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${file.stats.size}`);
    res.setHeader('Content-Length', String(range.end - range.start + 1));

    if ((req.method || '').toUpperCase() === 'HEAD') {
        res.end();
        return;
    }

    await pipeline(createReadStream(file.info, range), res);
};

const serveStaticBody = async (
    req: IncomingMessage,
    res: ServerResponse,
    file: StaticFile,
    options: StaticOptions
): Promise<void> => {
    res.setHeader('Accept-Ranges', 'bytes');

    const encoding = options.compression && shouldCompress(file.mimeType)
        ? acceptedEncoding(req)
        : null;

    if (encoding) {
        res.setHeader('Content-Encoding', encoding);
    } else {
        res.setHeader('Content-Length', String(file.stats.size));
    }

    if ((req.method || '').toUpperCase() === 'HEAD') {
        res.end();
        return;
    }

    const readStream = createReadStream(file.info);
    if (encoding === 'br') {
        await pipeline(readStream, createBrotliCompress(), res);
    } else if (encoding === 'gzip') {
        await pipeline(readStream, createGzip(), res);
    } else {
        await pipeline(readStream, res);
    }
};

export const serveStaticFile = async (
    root: string,
    pathname: string,
    req: IncomingMessage,
    res: ServerResponse,
    options: StaticOptions
): Promise<boolean> => {
    const method = (req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return false;

    try {
        const file = await resolveStaticFile(root, pathname);
        if (!file) return false;

        writeStaticHeaders(res, file, options.cspMode);

        if (isNotModified(req, file)) {
            res.statusCode = 304;
            res.end();
            return true;
        }

        const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : null;
        if (rangeHeader) await serveStaticRange(req, res, file, rangeHeader);
        else await serveStaticBody(req, res, file, options);
        return true;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
    }
};
