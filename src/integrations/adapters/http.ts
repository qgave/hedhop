// shared HTTP helpers for deployment adapters; keep free of Node built-ins so edge adapters can use it

export const DEFAULT_CACHE_CONTROL = 'private, no-store';
export const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const HASHED_ASSET_SRC = '^/assets/(?:[A-Za-z0-9_-]+-[A-Za-z0-9_-]{6,}|[0-9a-fA-F]{12})\\.[A-Za-z0-9]+$';
const HASHED_ASSET = new RegExp(HASHED_ASSET_SRC);
export const isHashedAssetPath = (pathname: string): boolean => HASHED_ASSET.test(pathname);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const isUnsafeMethod = (method: string | undefined): boolean =>
    !!method && !SAFE_METHODS.has(method.toUpperCase());

const HOP_BY_HOP_HEADERS = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
]);

type RawHeaders = Record<string, string | string[] | undefined>;

export const toWebHeaders = (rawHeaders: RawHeaders): Headers => {
    const headers = new Headers();

    for (const [key, value] of Object.entries(rawHeaders)) {
        if (value === undefined) continue;
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
        if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
        else headers.set(key, value);
    }

    return headers;
};

export const getSetCookieHeaders = (headers: Headers): string[] => {
    const withCookies = headers as Headers & { getSetCookie?: () => string[] };
    return withCookies.getSetCookie?.() ?? [];
};
