import { promises as fs } from 'fs'
import path from 'path'
import { normalizePath } from 'vite'
import { init, parse } from 'es-module-lexer'
import type { RouteDefinition, PageMetadata } from '../../api/types/index'

export interface RouteManifest {
    routes: AnalyzedRoute[]
    staticRoutes: string[]
    dynamicRoutes: string[]
    totalRoutes: number
    metadata: Map<string, PageMetadata>
}

export interface AnalyzedRoute {
    path: string
    isStatic: boolean
    params: string[]
    modulePath?: string
    dependencies: string[]
}

export interface AnalyzerOptions {
    pagesDir: string
    debug?: boolean
}

interface RouteVisitor {
    visit(route: RouteDefinition, context: VisitorContext): Promise<void>
}

interface VisitorContext {
    path: string
    parent: RouteDefinition | null
}

class ManifestVisitor implements RouteVisitor {
    readonly routes: AnalyzedRoute[] = []
    readonly metadata = new Map<string, PageMetadata>()
    private readonly root = normalizePath(process.cwd())

    constructor(private options: AnalyzerOptions) { }

    async visit(route: RouteDefinition, ctx: VisitorContext): Promise<void> {
        const currentPath = normalizePath(path.join(ctx.path, route.path || ''))

        if (route.page) {
            await this.processLeaf(route, currentPath)
        }

        if (route.children) {
            for (const child of route.children) {
                await this.visit(child, { path: currentPath, parent: route })
            }
        }
    }

    private async processLeaf(route: RouteDefinition, fullPath: string) {
        const params = (fullPath.match(/:([a-zA-Z0-9_]+)/g) || []).map(p => p.slice(1))

        this.routes.push({
            path: fullPath,
            isStatic: params.length === 0,
            params,
            modulePath: route.page,
            dependencies: route.page ? await this.analyzeDeps(route.page) : []
        })
    }

    private async analyzeDeps(modulePath: string): Promise<string[]> {
        try {
            const absolute = normalizePath(path.resolve(this.options.pagesDir, modulePath))
            if (!absolute.startsWith(this.root)) throw new Error(`Path traversal: ${absolute}`)

            const [imports] = parse(await fs.readFile(absolute, 'utf-8'))
            return imports.map(i => i.n).filter(Boolean) as string[]
        } catch {
            return []
        }
    }
}

export class RouteAnalyzer {
    constructor(private options: AnalyzerOptions) { }

    async analyze(definitions: RouteDefinition[]): Promise<RouteManifest> {
        await init
        const visitor = new ManifestVisitor(this.options)

        for (const def of definitions) {
            await visitor.visit(def, { path: '', parent: null })
        }

        const { routes } = visitor
        return {
            routes,
            staticRoutes: routes.filter(r => r.isStatic).map(r => r.path),
            dynamicRoutes: routes.filter(r => !r.isStatic).map(r => r.path),
            totalRoutes: routes.length,
            metadata: visitor.metadata
        }
    }
}

export const analyzeRoutes = (routes: RouteDefinition[], opts: AnalyzerOptions) =>
    new RouteAnalyzer(opts).analyze(routes)
