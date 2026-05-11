import { HedhopRouter } from './engine'
import { moduleRef, type ModuleRef } from '../types/branded'
import type { Middleware, PageModule, Route, RouteResult, RouterConfig } from '../types'

// refs are relative to src/, e.g. 'pages/home'; no path alias, leading junk is stripped defensively
const normalizeRef = (ref: string): ModuleRef => moduleRef(ref)

abstract class Builder {
    protected middlewares: Middleware[] = []
    private suspenseFlag?: boolean

    constructor(protected readonly target: string) { }

    suspense(flag = true): this {
        this.suspenseFlag = flag
        return this
    }

    middleware(...mw: Middleware[]): this {
        this.middlewares.push(...mw)
        return this
    }

    protected apply(route: Route): Route {
        if (this.middlewares.length > 0) route.middleware = [...this.middlewares]
        if (this.suspenseFlag !== undefined) route.suspense = this.suspenseFlag
        return route
    }
}

export class RouteBuilder extends Builder {
    page(page: string): Route {
        return this.apply({ path: this.target, page: normalizeRef(page) })
    }

    mount(dir: string): Route {
        return this.apply({ path: this.target, mount: normalizeRef(dir) })
    }
}

export const route = (path: string): RouteBuilder => new RouteBuilder(path)

export class LayoutBuilder extends Builder {
    children(routes: Route[]): Route {
        return this.apply({ layout: normalizeRef(this.target), children: routes })
    }
}

export const layout = (path: string): LayoutBuilder => new LayoutBuilder(path)

type ModuleLoader = (path: string) => Promise<PageModule>

// user-facing route DSL; init() injects the module loader before matching, the matching engine (HedhopRouter) is separate
export class Router {
    private routes: Route[] = []
    private notFoundPage?: string
    private errorPage?: string
    private debugFlag = false
    private engine: HedhopRouter | null = null

    map(...routes: Route[]): this {
        this.routes.push(...routes)
        return this
    }

    notFound(page: string): this {
        this.notFoundPage = normalizeRef(page)
        return this
    }

    error(page: string): this {
        this.errorPage = normalizeRef(page)
        return this
    }

    debug(flag = true): this {
        this.debugFlag = flag
        return this
    }

    toConfig(): RouterConfig {
        return {
            routes: this.routes,
            notFound: this.notFoundPage,
            error: this.errorPage,
            debug: this.debugFlag,
        }
    }

    getConfig(): RouterConfig {
        return this.toConfig()
    }

    init(loader: ModuleLoader, availableModules: string[]): void {
        this.engine = new HedhopRouter(this.toConfig(), loader, availableModules)
    }

    get ready(): boolean {
        return this.engine !== null
    }

    async match(
        pathname: string,
        options: { url?: string; request?: Request; skipApi?: boolean } = {}
    ): Promise<RouteResult> {
        if (!this.engine) throw new Error('[Hedhop] Router used before init')
        return this.engine.match(pathname, options)
    }
}
