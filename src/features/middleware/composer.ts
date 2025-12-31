import type { MwCtx, MwResult } from '../../api/types/index'
import type { Middleware } from './pipeline'

export * from './pipeline'
export * from './rate-limiter'

interface ExecCtx extends MwCtx {
    result?: MwResult
}

export function createResultMiddleware(
    check: (ctx: MwCtx) => boolean,
    result: MwResult
): Middleware {
    return async (ctx, next) => {
        if (check(ctx)) {
            (ctx as ExecCtx).result = result
            return
        }
        await next()
    }
}

export function redirect(
    check: (ctx: MwCtx) => boolean,
    path: string | ((ctx: MwCtx) => string),
    status = 302
): Middleware {
    return async (ctx, next) => {
        if (!check(ctx)) {
            await next()
            return
        }
        (ctx as ExecCtx).result = {
            type: 'redirect',
            path: typeof path === 'function' ? path(ctx) : path,
            status,
        }
    }
}

export function rewrite(
    check: (ctx: MwCtx) => boolean,
    path: string | ((ctx: MwCtx) => string)
): Middleware {
    return async (ctx, next) => {
        if (!check(ctx)) {
            await next()
            return
        }
        (ctx as ExecCtx).result = {
            type: 'rewrite',
            path: typeof path === 'function' ? path(ctx) : path,
        }
    }
}

export function logger(opts: { verbose?: boolean; log?: (msg: string) => void } = {}): Middleware {
    const log = opts.log || (process.env.NODE_ENV === 'development' ? console.log : () => { })

    return async (ctx, next) => {
        const start = Date.now()
        if (opts.verbose) log(`→ ${ctx.pathname}`)

        try {
            await next()
        } finally {
            const duration = Date.now() - start
            const result = (ctx as ExecCtx).result
            const msg = opts.verbose
                ? `← ${ctx.pathname} [${result?.type || 'next'}] ${duration}ms`
                : `${ctx.pathname} ${duration}ms`
            log(msg)
        }
    }
}

export function errorHandler(
    handler: (error: Error, ctx: MwCtx) => MwResult | Promise<MwResult>
): Middleware {
    return async (ctx, next) => {
        try {
            await next()
        } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            (ctx as ExecCtx).result = await handler(error, ctx)
        }
    }
}
