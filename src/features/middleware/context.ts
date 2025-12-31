import type { MwCtx } from '../../api/types/index';

export function getQuery(ctx: MwCtx): Record<string, string> {
    try {
        return Object.fromEntries(new URL(ctx.url).searchParams)
    } catch {
        return {}
    }
}

export function getQueryParam(ctx: MwCtx, key: string): string | null {
    return getQuery(ctx)[key] ?? null;
}
