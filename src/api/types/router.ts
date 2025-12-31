import type { Params, PageProps, PageConfig } from './page'
import type { Middleware } from './middleware'

export type Route = PageRoute | MountRoute | LayoutRoute

type BaseRoute = {
    path?: string
    middleware?: Middleware[]
    error?: React.ReactElement
}

export type PageRoute = BaseRoute & {
    page: string
    path: string
    element?: never
    layout?: never
    children?: never
    mount?: never
}

export type MountRoute = BaseRoute & {
    mount: string
    path: string
    element?: never
    layout?: never
    children?: never
    page?: never
}

export type LayoutRoute = BaseRoute & {
    layout: string
    children: Route[]
    element?: never
    page?: never
    mount?: never
}

export type RouterConfig = {
    routes: Route[]
    notFound?: string
    error?: string
    fallback?: React.ReactNode
    errorElement?: React.ReactElement
    debug?: boolean
}

export type RouteResult = {
    component: React.ReactNode
    config: PageConfig
    params: Params
    redirect?: { path: string; status: number; headers?: HeadersInit }
}

export type NavigationState = {
    isPending: boolean
    currentPath: string
}

export type RouteDefinition = Route
