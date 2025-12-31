import { normalizePath } from 'vite'
import path from 'path'
import type { RouteScanner, MountedRoute } from './route-scanner'

export interface RouteContext {
    scanner: RouteScanner
    resolvePath(p: string): string
    parentPath?: string
}

export interface ResolvedRoute {
    path: string
    component: string
    layouts: string[]
    pattern?: string
}

export interface RouteConfig {
    path?: string
    page?: string
    mount?: string
    layout?: string
    children?: RouteConfig[]
}

export interface RouteExpression {
    interpret(context: RouteContext): Promise<ResolvedRoute[]>
}

export class PageExpression implements RouteExpression {
    constructor(private path: string, private page: string) { }

    async interpret(ctx: RouteContext): Promise<ResolvedRoute[]> {
        const fullPath = path.posix.join(ctx.parentPath || '/', this.path)
        return [{
            path: fullPath === '.' ? '/' : fullPath,
            component: ctx.resolvePath(this.page),
            layouts: []
        }]
    }
}

export class MountExpression implements RouteExpression {
    constructor(private path: string, private mount: string) { }

    async interpret(ctx: RouteContext): Promise<ResolvedRoute[]> {
        const basePath = path.posix.join(ctx.parentPath || '/', this.path)
        const mounted = await ctx.scanner.scan(basePath, this.mount)

        return mounted.map((route: MountedRoute) => ({
            path: route.path,
            component: route.page,
            pattern: route.pattern,
            layouts: []
        }))
    }
}

export class LayoutExpression implements RouteExpression {
    constructor(private layout: string, private children: RouteExpression[]) { }

    async interpret(ctx: RouteContext): Promise<ResolvedRoute[]> {
        const results = await Promise.all(
            this.children.map(c => c.interpret(ctx))
        )
        const childRoutes = results.flat()
        const layoutPath = ctx.resolvePath(this.layout)

        return childRoutes.map(route => ({
            ...route,
            layouts: [layoutPath, ...route.layouts]
        }))
    }
}

export class RouterInterpreter {
    parse(config: RouteConfig[]): RouteExpression {
        const exprs = config.filter(Boolean).map(c => this.createExpression(c))
        return new CompositeExpression(exprs)
    }

    private createExpression(route: RouteConfig): RouteExpression {
        if (route.mount) {
            return new MountExpression(route.path || '/', route.mount)
        }

        if (route.children) {
            const composite = new CompositeExpression(
                route.children.map(c => this.createExpression(c)),
                route.path
            )

            if (route.layout) {
                return new LayoutExpression(route.layout, [composite])
            }
            return composite
        }

        if (route.page) {
            return new PageExpression(route.path ?? '/', route.page)
        }

        return new NullExpression()
    }
}

class CompositeExpression implements RouteExpression {
    constructor(
        private children: RouteExpression[],
        private basePath?: string
    ) { }

    async interpret(ctx: RouteContext): Promise<ResolvedRoute[]> {
        const newCtx = {
            ...ctx,
            parentPath: this.basePath
                ? path.posix.join(ctx.parentPath || '/', this.basePath)
                : ctx.parentPath
        }

        const results = await Promise.all(this.children.map(c => c.interpret(newCtx)))
        return results.flat()
    }
}

class NullExpression implements RouteExpression {
    async interpret(): Promise<ResolvedRoute[]> {
        return []
    }
}
