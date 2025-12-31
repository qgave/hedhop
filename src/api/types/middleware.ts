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


export const next = (): MiddlewareResult => ({ type: 'next' })
export const redirect = (path: string, status = 302): MiddlewareResult => ({ type: 'redirect', path, status })
export const rewrite = (path: string): MiddlewareResult => ({ type: 'rewrite', path })
export const error = (status: number, body?: string): MiddlewareResult => ({ type: 'error', status, body })
