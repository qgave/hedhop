export function escapeHtml(unsafe: string): string {
    return unsafe
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function stripHtml(html: string): string {
    return html.replace(/<[^>]*>/g, '');
}

export function escapeSqlLike(value: string): string {
    return value.replace(/[%_\\]/g, '\\$&');
}

export function isValidEmail(email: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function isValidUrl(url: string): boolean {
    try {
        new URL(url);
        return true;
    } catch {
        return false;
    }
}

export function sanitizeUrl(url: string): string {
    const trimmed = url.trim().toLowerCase();
    const dangerousProtocols = ['javascript:', 'data:', 'vbscript:'];

    return dangerousProtocols.some(p => trimmed.startsWith(p))
        ? 'about:blank'
        : url;
}

export function sanitizeAttribute(name: string, value: string): { name: string; value: string } | null {
    const lowerName = name.toLowerCase().trim();

    if (/^on/i.test(lowerName)) return null;

    const dangerousAttrs = new Set(['srcdoc', 'formaction', 'xlink:href']);
    if (dangerousAttrs.has(lowerName)) return null;

    const urlAttrs = new Set(['href', 'src', 'action', 'poster', 'data', 'codebase']);
    if (urlAttrs.has(lowerName)) {
        const sanitizedUrl = sanitizeUrl(value);
        if (sanitizedUrl === 'about:blank' && value !== 'about:blank') return null;
        return { name: lowerName, value: sanitizedUrl };
    }

    return { name: lowerName, value: escapeHtml(value) };
}

export function sanitizeFilename(filename: string): string {
    return filename
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '.')
        .substring(0, 255);
}

export function sanitizeInteger(
    value: unknown,
    options: { min?: number; max?: number; default?: number } = {}
): number {
    const num = parseInt(String(value), 10);

    if (isNaN(num)) {
        return options.default ?? 0;
    }

    if (options.min !== undefined && num < options.min) return options.min;
    if (options.max !== undefined && num > options.max) return options.max;

    return num;
}

export function sanitizeString(
    value: unknown,
    options: { maxLength?: number; allowedChars?: RegExp } = {}
): string {
    let str = String(value);

    if (options.allowedChars) {
        const inverseRegex = new RegExp(`[^${options.allowedChars.source}]`, 'g');
        str = str.replace(inverseRegex, '');
    }

    if (options.maxLength !== undefined) {
        str = str.substring(0, options.maxLength);
    }

    return str;
}

export function sanitizeObject<T extends Record<string, unknown>>(
    obj: T,
    allowedKeys: string[]
): Partial<T> {
    const sanitized: Partial<T> = {};
    const keys = new Set(allowedKeys);

    for (const key in obj) {
        if (keys.has(key)) {
            sanitized[key] = obj[key];
        }
    }

    return sanitized;
}
