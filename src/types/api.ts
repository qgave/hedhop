import type { PageParams } from './page'

export type APIContext = {
    request: Request
    params: PageParams
    url: URL
}

export type APIHandler = (ctx: APIContext) => Response | Promise<Response>

export type APIRoute = {
    GET?: APIHandler
    POST?: APIHandler
    PUT?: APIHandler
    DELETE?: APIHandler
    [method: string]: APIHandler | undefined
}

