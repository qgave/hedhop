import type { MwCtx, MwResult } from '../../api/types/index'

export type NextFunction = () => Promise<void>
export type Middleware = (ctx: MwCtx, next: NextFunction) => Promise<void> | void
export type PipelineResult = MwResult | void

export class Pipeline {
    private stack: Middleware[] = []

    use(middleware: Middleware) {
        this.stack.push(middleware)
        return this
    }

    async execute(ctx: MwCtx): Promise<PipelineResult> {
        let index = -1
        const dispatch = async (i: number): Promise<void> => {
            if (i <= index) throw new Error('next() called multiple times')
            index = i
            const fn = this.stack[i]
            if (!fn) return
            await fn(ctx, dispatch.bind(null, i + 1))
        }
        await dispatch(0)
    }
}

export type OnionMiddleware = Middleware
export type ComposedMiddleware = (ctx: MwCtx) => Promise<void>

export function compose(middlewares: Middleware[]): ComposedMiddleware {
    return async (ctx: MwCtx) => {
        const pipeline = new Pipeline()
        middlewares.forEach(m => pipeline.use(m))
        await pipeline.execute(ctx)
    }
}
