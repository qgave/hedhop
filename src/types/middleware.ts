import type { Params } from './page'

export type MiddlewareContext = {
    pathname: string
    params: Params
    url: string
    request?: Request
}

export type MiddlewareResult =
    | { type: 'next' }
    | { type: 'redirect'; path: string; status?: number; headers?: HeadersInit }
    | { type: 'rewrite'; path: string }
    | { type: 'error'; status: number; body?: string }

export type Middleware = (ctx: MiddlewareContext) => MiddlewareResult | Promise<MiddlewareResult>

export type MwCtx = MiddlewareContext
export type MwResult = MiddlewareResult
