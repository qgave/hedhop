import type { Plugin, UserConfig, ViteDevServer } from 'vite'
import { normalizePath } from 'vite'
import react from '@vitejs/plugin-react-swc'
import rsc from '@vitejs/plugin-rsc'
import path from 'path'
import fs from 'node:fs'
import { fileURLToPath } from 'url'
import { boundaryValidator } from './boundary-validator.js'
import { loadHedhopConfig, type Hedhop } from './config-loader.js'
import { RouteScanner } from './route-scanner.js'
import { RouterInterpreter, type RouteContext, type RouteConfig } from './router-interpreter.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VIRTUAL_ROUTES_ID = 'virtual:hedhop/routes'
const RESOLVED_VIRTUAL_ROUTES_ID = '\0' + VIRTUAL_ROUTES_ID

export interface HedhopPluginOptions {
    pagesDir?: string
    debug?: boolean
    optimizeHMR?: boolean
    validateBoundaries?: boolean
}

function resolve(...args: string[]) {
    return normalizePath(path.resolve(...args))
}


export function hedhop(options: HedhopPluginOptions = {}): Plugin[] {
    const { pagesDir = 'src/pages', validateBoundaries = true } = options
    const potentialRuntimeDir = resolve(__dirname, '..', 'runtime')
    const hasRuntime = fs.existsSync(potentialRuntimeDir)

    const distPkgPath = resolve(__dirname, '..', 'package.json')

    const isDist = fs.existsSync(distPkgPath)

    let baseDir: string
    let rscEntry: string
    let clientEntry: string
    let ssrEntry: string

    if (hasRuntime) {
        baseDir = resolve(__dirname, '..')
        rscEntry = 'runtime/entries/rsc.tsx'
        clientEntry = 'runtime/entries/client.tsx'
        ssrEntry = 'runtime/ssr/entry.tsx'
    } else {
        baseDir = resolve(__dirname, '../../..')
        rscEntry = 'src/runtime/entries/rsc.tsx'
        clientEntry = 'src/runtime/entries/client.tsx'
        ssrEntry = 'src/engine/rendering/ssr/entry.tsx'
    }

    let projectRoot = normalizePath(process.cwd())
    let hedhopConfig: Hedhop | undefined
    let routeScanner: RouteScanner | undefined
    let routerInterpreter: RouterInterpreter | undefined
    let isBuild = false

    const hedhopPlugin: Plugin = {
        name: 'vite-plugin-hedhop',
        enforce: 'pre',

        async config(_, env): Promise<UserConfig> {
            projectRoot = normalizePath(process.cwd())
            isBuild = env.command === 'build'

            try {
                hedhopConfig = await loadHedhopConfig(projectRoot, env.command, env.mode)
            } catch (e) {
                if (isBuild) throw e
                console.warn('[Hedhop] Failed to load config:', e)
                hedhopConfig = { router: { routes: [] } }
            }

            return {
                environments: {
                    rsc: {
                        build: {
                            rollupOptions: {
                                input: { index: resolve(baseDir, rscEntry) }
                            }
                        }
                    },
                    ssr: {
                        build: {
                            rollupOptions: {
                                input: { index: resolve(baseDir, ssrEntry) }
                            }
                        }
                    },
                    client: {
                        build: {
                            rollupOptions: {
                                input: { index: resolve(baseDir, clientEntry) }
                            }
                        }
                    },
                },
                build: { target: 'esnext', minify: !hedhopConfig.debug },
                optimizeDeps: { exclude: ['hedhop'] },
                ssr: { noExternal: ['hedhop'], optimizeDeps: { exclude: ['hedhop'] } },
                define: {
                    '__HEDHOP_DEBUG__': JSON.stringify(hedhopConfig.debug ?? false),
                    '__HEDHOP_PAGES_DIR__': JSON.stringify(pagesDir),
                },
                resolve: {
                    alias: {
                        hedhop: 'hedhop'
                    }
                },
                server: {
                    port: 7105,
                    hmr: { overlay: true }
                },
            }
        },

        configResolved(config) {
            projectRoot = normalizePath(config.root)
            if (!routeScanner) routeScanner = new RouteScanner(projectRoot)
            if (!routerInterpreter) routerInterpreter = new RouterInterpreter()
        },

        resolveId(id) {
            if (id === VIRTUAL_ROUTES_ID) return RESOLVED_VIRTUAL_ROUTES_ID
        },

        async load(id) {
            if (id === RESOLVED_VIRTUAL_ROUTES_ID) {
                if (!hedhopConfig?.router?.routes || !routeScanner || !routerInterpreter) {
                    return 'export const routes = []'
                }

                try {
                    const context: RouteContext = {
                        scanner: routeScanner,
                        resolvePath: (p) => {
                            if (p.startsWith('@/')) return resolve(projectRoot, 'src', p.slice(2))
                            return resolve(projectRoot, p)
                        }
                    }

                    const expression = routerInterpreter.parse(hedhopConfig.router.routes as RouteConfig[])
                    const finalRoutes = await expression.interpret(context)

                    return `export const routes = ${JSON.stringify(finalRoutes, null, 2)};`
                } catch (e) {
                    if (isBuild) throw e
                    console.error('[Hedhop] Route resolution failed:', e)
                    const errorMsg = e instanceof Error ? e.message : String(e)
                    return `
                        export const routes = []
                        if (typeof window !== 'undefined') {
                            console.error("[Hedhop] Routing Error: ${errorMsg.replace(/"/g, '\\"')}")
                        }
                    `
                }
            }
        },

        configureServer(server: ViteDevServer) {
            server.watcher.on('all', (eventName, file) => {
                if (file.includes('node_modules') || file.includes('/.')) return

                if (routeScanner?.invalidate(file)) {
                    const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ROUTES_ID)
                    if (mod) {
                        server.moduleGraph.invalidateModule(mod)
                        server.ws.send({ type: 'full-reload', path: '*' })
                    }
                }
            })
        },
    }

    const plugins: Plugin[] = [react(), rsc(), hedhopPlugin].flat() as Plugin[]
    if (validateBoundaries) plugins.push(boundaryValidator({ enabled: true, strict: false }))

    return plugins
}
