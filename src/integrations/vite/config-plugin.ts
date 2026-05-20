import path from 'node:path'
import type { Plugin, ResolvedConfig, UserConfig } from 'vite'
import { loadHedhopConfigWithMeta, writeRuntimeConfig, type Hedhop } from '../../config/load.ts'
import type { HedhopPluginOptions } from './options.ts'
import { resolveViteConfig } from './resolve-config.ts'

export const createHedhopConfigPlugin = (
    options: HedhopPluginOptions,
    onConfigLoaded?: (config: Hedhop) => void
): Plugin => {
    let configDependencies: string[] = []
    let loadedHedhopConfig: Hedhop | undefined
    let projectRoot = process.cwd()

    return {
        name: 'vite-plugin-hedhop',
        enforce: 'pre',

        async config(userConfig, env): Promise<UserConfig> {
            projectRoot = userConfig.root ? path.resolve(process.cwd(), userConfig.root) : process.cwd()
            const loaded = await loadHedhopConfigWithMeta(projectRoot, env.command, env.mode)
            configDependencies = [...new Set([...loaded.dependencies, ...(loaded.configFile ? [loaded.configFile] : [])])]
            const hedhopConfig = options.debug !== undefined
                ? { ...loaded.config, debug: options.debug }
                : loaded.config
            loadedHedhopConfig = hedhopConfig
            onConfigLoaded?.(hedhopConfig)
            return resolveViteConfig(hedhopConfig, userConfig, env)
        },

        buildApp: {
            order: 'post',
            async handler() {
                if (!loadedHedhopConfig) return
                await writeRuntimeConfig(projectRoot, loadedHedhopConfig)
            },
        },

        configResolved(config: ResolvedConfig) {
            for (const dependency of configDependencies) {
                if (!config.configFileDependencies.includes(dependency)) {
                    config.configFileDependencies.push(dependency)
                }
            }
        },
    }
}
