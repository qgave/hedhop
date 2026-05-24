import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import rsc from '@vitejs/plugin-rsc'
import {
    DEV_CLIENT_ENTRY_SHORT_PATH,
    DEV_CLIENT_ENTRY_VIRTUAL_PATH,
} from '../../shared/constants/index.ts'
import { actionManifestPlugin } from './action-manifest.ts'
import { boundaryValidator } from './boundary-validator.ts'
import { createHedhopConfigPlugin } from './config-plugin.ts'
import { devWarmupPlugin } from './dev-warmup.ts'
import type { HedhopPluginOptions } from './options.ts'

export type { HedhopPluginOptions } from './options.ts'

const devClientEntryPlugin = (): Plugin => ({
    name: 'vite-plugin-hedhop:dev-client-entry',
    apply: 'serve',
    configureServer(server) {
        server.middlewares.use((req, _res, next) => {
            if (req.url?.includes(DEV_CLIENT_ENTRY_SHORT_PATH)) {
                req.url = req.url.replace(DEV_CLIENT_ENTRY_SHORT_PATH, DEV_CLIENT_ENTRY_VIRTUAL_PATH)
            }
            next()
        })
    },
})

/** Public Vite plugin: React, RSC + server actions, config defaults, action manifest, optional boundary validator. */
export const hedhop = (options: HedhopPluginOptions = {}): Plugin[] => {
    const { validateBoundaries = true } = options
    let warmup: boolean | string[] | undefined

    const plugins: Plugin[] = [
        devClientEntryPlugin(),
        devWarmupPlugin(() => warmup),
        react(),
        rsc({
            ...(process.env.HEDHOP_ACTIONS_KEY
                ? { defineEncryptionKey: 'process.env.HEDHOP_ACTIONS_KEY' }
                : {}),
        }),
        createHedhopConfigPlugin(options, (config) => {
            warmup = config.server.warmup
        }),
        actionManifestPlugin({ pagesDir: options.pagesDir }),
    ].flat()

    if (validateBoundaries) {
        plugins.push(boundaryValidator({ enabled: true, strict: options.boundaryStrict ?? false }))
    }
    return plugins
}
