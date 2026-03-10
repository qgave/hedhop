import type { Middleware, MwCtx, MwResult } from '../../types'

export const runMiddleware = async (middlewares: Middleware[], ctx: MwCtx): Promise<MwResult> => {
    for (const middleware of middlewares) {
        const result = await middleware(ctx)
        if (result.type !== 'next') return result
    }
    return { type: 'next' }
}
