import type { Middleware, MwCtx, MwResult } from '../../api/types/index'
import type { OnionMiddleware, NextFunction } from './composer'
import { compose } from './composer'

type CtxWithResult = MwCtx & { result?: MwResult }

export function convertToOnion(mw: Middleware): OnionMiddleware {
    return async (ctx: MwCtx, next: NextFunction) => {
        const result = await mw(ctx)
        if (result.type === 'next') await next()
        else (ctx as CtxWithResult).result = result
    }
}

export async function runMiddleware(middlewares: (Middleware | OnionMiddleware)[], ctx: MwCtx): Promise<MwResult> {
    if (middlewares.length === 0) return { type: 'next' }
    const ctxWithResult = ctx as CtxWithResult
    const onion: OnionMiddleware[] = middlewares.map(mw =>
        mw.length === 2 ? mw as OnionMiddleware : convertToOnion(mw as Middleware)
    )
    await compose(onion)(ctxWithResult)
    return ctxWithResult.result ?? { type: 'next' }
}

export function createMiddlewareChain(middlewares: (Middleware | OnionMiddleware)[]): Middleware {
    return (ctx: MwCtx) => runMiddleware(middlewares, ctx)
}
