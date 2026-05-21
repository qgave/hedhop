import fs from 'node:fs/promises'
import path from 'node:path'
import glob from 'fast-glob'
import { normalizePath, type Plugin } from 'vite'
import { hasUseClientDirective } from '../../shared/utils/client-directive.ts'

type WarmupOption = boolean | string[]

const matchesWarmupFilter = (id: string, filters: readonly string[]): boolean =>
    filters.some((filter) => {
        const prefix = filter.replace(/\/+$/, '')
        return id === prefix || id.startsWith(prefix + '/')
    })

const findClientModules = async (root: string, filters?: readonly string[]): Promise<string[]> => {
    const files = await glob('src/**/*.{ts,tsx,js,jsx}', {
        cwd: root,
        absolute: true,
        onlyFiles: true,
    })

    const clients: string[] = []
    for (const file of files) {
        const id = '/' + normalizePath(path.relative(root, file))
        if (filters && !matchesWarmupFilter(id, filters)) continue
        const source = await fs.readFile(file, 'utf8')
        if (!hasUseClientDirective(source)) continue
        clients.push(id)
    }
    return clients
}

interface SsrDevEnvironment {
    runner: { import(id: string): Promise<unknown> }
}

const formatWarmupError = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const warmClientModules = async (
    root: string,
    logger: { warn(message: string): void },
    runner: SsrDevEnvironment['runner'],
    filters?: readonly string[]
): Promise<void> => {
    const clientModules = await findClientModules(root, filters)
    for (const id of clientModules) {
        try {
            await runner.import(id)
        } catch (error) {
            logger.warn(`[Hedhop] Failed to warm client module ${id}: ${formatWarmupError(error)}`)
        }
    }
}

/** Warm client modules before the first SSR request so cold starts don't stream Suspense fallback scripts into HTML. */
export const devWarmupPlugin = (
    getWarmup: () => WarmupOption | undefined = () => true
): Plugin => ({
    name: 'hedhop:dev-warmup',
    apply: 'serve',

    configureServer(server) {
        const warmupOption = getWarmup()
        if (warmupOption === false) return

        let warmup: Promise<void> | undefined
        const filters = Array.isArray(warmupOption) ? warmupOption : undefined
        const environment = server.environments.ssr as unknown as SsrDevEnvironment

        const warm = async (): Promise<void> => {
            try {
                await warmClientModules(server.config.root, server.config.logger, environment.runner, filters)
            } catch (error) {
                server.config.logger.warn(`[Hedhop] Client warm-up failed: ${formatWarmupError(error)}`)
            }
        }

        server.middlewares.use((_req, _res, next) => {
            warmup ??= warm()
            void warmup.finally(() => next())
        })
    },
})
