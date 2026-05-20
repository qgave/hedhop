import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
    loadRuntimeConfig,
    writeRuntimeConfig,
    type Hedhop,
} from '../../../src/config/load'
import { parseConfig } from '../../../src/config/schema'
import { createHedhopConfigPlugin } from '../../../src/integrations/vite/config-plugin'

const dirs: string[] = []

const createDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'hedhop-runtime-config-'))
    dirs.push(dir)
    return dir
}

afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('runtime config generation', () => {
    it('writes the selected runtime sections and loads them without touching the source config', async () => {
        const dir = await createDir()
        const config = parseConfig({
            server: { port: 8123, trustProxy: true, maxBodySize: 4096 },
            security: {
                csp: 'enforce',
                allowedOrigins: ['https://app.example.com'],
                trustSameSite: true,
                exemptPaths: ['/api/webhook'],
            },
        }) as Hedhop
        const file = await writeRuntimeConfig(dir, config)
        expect(file).toBe(join(dir, 'dist/.hedhop/runtime-config.json'))

        const raw = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
        expect(raw).not.toHaveProperty('vite')
        expect(raw).not.toHaveProperty('env')
        expect(raw).toMatchObject({
            server: { port: 8123, trustProxy: true, maxBodySize: 4096 },
            security: { csp: 'enforce', trustSameSite: true },
        })

        // A different source config must not affect start when runtime config exists.
        await writeFile(
            join(dir, 'hedhop.config.mjs'),
            'export default { server: { port: 9999 } }\n'
        )
        const loaded = await loadRuntimeConfig(dir)
        expect(loaded.server.port).toBe(8123)
        expect(loaded.server.trustProxy).toBe(true)
        expect(loaded.security.allowedOrigins).toEqual(['https://app.example.com'])
    })

    it('falls back to the source config loader when runtime-config.json is absent or invalid', async () => {
        const dir = await createDir()
        await writeFile(
            join(dir, 'hedhop.config.mjs'),
            [
                'export default ({ command, mode }) => ({',
                '    server: { port: 8456 },',
                '    security: { trustSameSite: command === "build" && mode === "production" },',
                '})',
                '',
            ].join('\n')
        )

        const first = await loadRuntimeConfig(dir)
        expect(first.server.port).toBe(8456)
        expect(first.security.trustSameSite).toBe(true)

        await writeRuntimeConfig(dir, parseConfig({ server: { port: 8000 } }) as Hedhop)
        const brokenPath = join(dir, 'dist/.hedhop/runtime-config.json')
        await writeFile(brokenPath, '{ invalid json')
        const fallback = await loadRuntimeConfig(dir)
        expect(fallback.server.port).toBe(8456)
    })

    it('writes runtime config from the config plugin buildApp hook', async () => {
        const dir = await createDir()
        await writeFile(
            join(dir, 'hedhop.config.mjs'),
            'export default { server: { port: 8674 } }\n'
        )
        const plugin = createHedhopConfigPlugin({})
        const configHook = plugin.config as (
            config: { root: string },
            env: { command: 'build'; mode: string }
        ) => Promise<unknown>
        await configHook({ root: dir }, { command: 'build', mode: 'production' })

        const buildApp = plugin.buildApp as
            | { handler?: (builder: unknown) => Promise<void> | void }
            | ((builder: unknown) => Promise<void> | void)
            | undefined
        const handler = typeof buildApp === 'function' ? buildApp : buildApp?.handler
        expect(typeof handler).toBe('function')
        await handler?.call({}, { config: { root: dir } })

        const raw = JSON.parse(
            await readFile(join(dir, 'dist/.hedhop/runtime-config.json'), 'utf8')
        ) as { server: { port: number } }
        expect(raw.server.port).toBe(8674)
    })
})
