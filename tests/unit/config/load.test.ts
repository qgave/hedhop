import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfigFromFile } from 'vite'
import { createHedhopConfigPlugin } from '../../../src/integrations/vite/config-plugin'
import { loadHedhopConfig, loadHedhopConfigWithMeta } from '../../../src/config/load'
import { defaults } from '../../../src/config/schema'

vi.mock('vite', async (importOriginal) => {
    const actual = await importOriginal<typeof import('vite')>()
    return { ...actual, loadConfigFromFile: vi.fn() }
})

const tempDirs: string[] = []

async function configDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'hedhop-config-'))
    tempDirs.push(dir)
    return dir
}

afterEach(async () => {
    vi.mocked(loadConfigFromFile).mockReset()
    await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('loadHedhopConfig', () => {
    it('returns defaults when there is no config file', async () => {
        const dir = await configDir()
        const config = await loadHedhopConfig(dir, 'build', 'production')
        expect(config.server.port).toBe(7105)
    })

    it('returns config file dependencies for Vite watch restarts', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        const dependency = join(dir, 'config-helper.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: {},
            dependencies: [file, dependency],
        } as never)

        const loaded = await loadHedhopConfigWithMeta(dir, 'serve', 'development')
        expect(loaded.configFile).toBe(file)
        expect(loaded.dependencies).toEqual([file, dependency])

        const plugin = createHedhopConfigPlugin({})
        await (plugin.config as (config: { root: string }, env: { command: string; mode: string }) => Promise<unknown>)(
            { root: dir },
            { command: 'serve', mode: 'development' }
        )
        const resolved = { configFileDependencies: ['/vite.config.ts'] }
        ;(plugin.configResolved as (config: typeof resolved) => void)(resolved)
        expect(resolved.configFileDependencies).toEqual(['/vite.config.ts', file, dependency])
        ;(plugin.configResolved as (config: typeof resolved) => void)(resolved)
        expect(resolved.configFileDependencies).toEqual(['/vite.config.ts', file, dependency])
    })

    it('notifies the loaded config callback', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { debug: false },
            dependencies: [file],
        } as never)

        const onLoaded = vi.fn()
        const plugin = createHedhopConfigPlugin({}, onLoaded)
        await (plugin.config as (config: { root: string }, env: { command: string; mode: string }) => Promise<unknown>)(
            { root: dir },
            { command: 'serve', mode: 'development' }
        )
        expect(onLoaded).toHaveBeenCalledWith(expect.objectContaining({ debug: false }))
    })

    it('does not hide errors from an existing config', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockRejectedValue(
            new Error(`Could not resolve ./missing from ${file}`)
        )

        await expect(loadHedhopConfig(dir, 'build', 'production')).rejects.toThrow(/Could not resolve/)
    })

    it('rejects non-object config exports with a coded error', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')

        for (const invalid of [null, 'invalid', 42, []]) {
            vi.mocked(loadConfigFromFile).mockResolvedValue({
                path: file,
                config: invalid,
                dependencies: [file],
            } as never)
            await expect(loadHedhopConfig(dir, 'build', 'production')).rejects.toMatchObject({
                name: 'HedhopConfigError',
                code: 'HEDHOP_E1001',
            })
        }
    })

    it('rejects invalid env and mode override values with a coded error', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')

        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { env: null },
            dependencies: [file],
        } as never)
        await expect(loadHedhopConfig(dir, 'build', 'production')).rejects.toMatchObject({
            name: 'HedhopConfigError',
            code: 'HEDHOP_E1001',
            message: expect.stringContaining('env'),
        })

        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { env: { development: null } },
            dependencies: [file],
        } as never)
        await expect(loadHedhopConfig(dir, 'serve', 'development')).rejects.toMatchObject({
            name: 'HedhopConfigError',
            code: 'HEDHOP_E1001',
            message: expect.stringContaining('env.development'),
        })
    })

    it('ignores prototype pollution keys and inherited properties during deep merge', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')

        const raw = JSON.parse(
            '{"__proto__":{"polluted":true},"vite":{"__proto__":{"pollutedNested":true}},"server":{"port":9000}}'
        ) as Record<string, unknown>
        raw.routing = Object.assign(Object.create({ base: '/evil' }), { trailingSlash: 'add' })

        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: raw,
            dependencies: [file],
        } as never)

        const config = await loadHedhopConfig(dir, 'build', 'production')
        expect(config.server.port).toBe(9000)
        expect(config.routing.base).toBe('/')
        expect(config.routing.trailingSlash).toBe('add')
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
        const vite = config.vite as Record<string, unknown> | undefined
        expect(vite?.pollutedNested).toBeUndefined()
        expect((Object.getPrototypeOf(vite ?? {}) as Record<string, unknown>).pollutedNested).toBeUndefined()
    })

    it('preserves non-plain values such as Date, RegExp, Map and Set in nested records', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        const date = new Date('2026-01-02T03:04:05.000Z')
        const pattern = /\.(glb|gltf)$/
        const map = new Map([['key', 'value']])
        const set = new Set(['a', 'b'])
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: {
                vite: {
                    define: { BUILD_TIME: date },
                    assetsInclude: pattern,
                    extra: { map, set },
                },
            },
            dependencies: [file],
        } as never)

        const config = await loadHedhopConfig(dir, 'build', 'production')
        const vite = config.vite as {
            define: { BUILD_TIME: unknown }
            assetsInclude: unknown
            extra: { map: unknown; set: unknown }
        }
        expect(vite.define.BUILD_TIME).toBe(date)
        expect(vite.assetsInclude).toBe(pattern)
        expect(vite.extra.map).toBe(map)
        expect(vite.extra.set).toBe(set)
    })

    it('merges env mode overrides deeply and isolates modes', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: {
                server: { port: 8100, host: '0.0.0.0' },
                routing: { trailingSlash: 'add' },
                env: {
                    development: {
                        server: { port: 8200 },
                        routing: { base: '/dev' },
                    },
                    production: {
                        server: { ssrTimeout: 30000 },
                        routing: { base: '/prod' },
                    },
                },
            },
            dependencies: [file],
        } as never)

        const dev = await loadHedhopConfig(dir, 'serve', 'development')
        expect(dev.debug).toBe(true)
        expect(dev.hmr).toBe(true)
        expect(dev.server).toMatchObject({
            port: 8200,
            host: '0.0.0.0',
            ssrTimeout: 15000,
            warmup: true,
        })
        expect(dev.routing).toMatchObject({ base: '/dev', trailingSlash: 'add' })

        const prod = await loadHedhopConfig(dir, 'build', 'production')
        expect(prod.debug).toBe(false)
        expect(prod.server).toMatchObject({
            port: 8100,
            host: '0.0.0.0',
            ssrTimeout: 30000,
            warmup: false,
        })
        expect(prod.routing).toMatchObject({ base: '/prod', trailingSlash: 'add' })
    })

    it('returns defaults with config metadata when loadConfigFromFile returns null', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue(null as never)

        const loaded = await loadHedhopConfigWithMeta(dir, 'serve', 'development')
        expect(loaded.configFile).toBe(file)
        expect(loaded.dependencies).toEqual([file])
        expect(loaded.config).toEqual(defaults({ command: 'serve', mode: 'development' }))
    })

    it('falls back to the config file when dependencies are undefined', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { server: { port: 8123 } },
        } as never)

        const loaded = await loadHedhopConfigWithMeta(dir, 'build', 'production')
        expect(loaded.configFile).toBe(file)
        expect(loaded.dependencies).toEqual([file])
        expect(loaded.config.server.port).toBe(8123)
    })

    it('replaces arrays instead of merging them in mode overrides', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: {
                server: { warmup: ['/src/base-a', '/src/base-b'] },
                vite: { optimizeDeps: { include: ['base-a', 'base-b'] } },
                env: {
                    development: {
                        server: { warmup: ['/src/dev'] },
                        vite: { optimizeDeps: { include: ['dev-only'] } },
                    },
                },
            },
            dependencies: [file],
        } as never)

        const dev = await loadHedhopConfig(dir, 'serve', 'development')
        expect(dev.server.warmup).toEqual(['/src/dev'])
        expect((dev.vite as { optimizeDeps?: { include?: string[] } }).optimizeDeps?.include)
            .toEqual(['dev-only'])

        const prod = await loadHedhopConfig(dir, 'build', 'production')
        expect(prod.server.warmup).toEqual(['/src/base-a', '/src/base-b'])
        expect((prod.vite as { optimizeDeps?: { include?: string[] } }).optimizeDeps?.include)
            .toEqual(['base-a', 'base-b'])
    })

    it('ignores constructor and prototype pollution keys during deep merge', async () => {
        const dir = await configDir()
        const file = join(dir, 'hedhop.config.ts')
        await writeFile(file, 'export default {}')
        const raw = JSON.parse(
            '{"constructor":{"prototype":{"polluted":true}},"prototype":{"polluted":true},"server":{"port":9001,"constructor":{"prototype":{"nested":true}},"prototype":{"x":1}},"vite":{"constructor":{"prototype":{"nested":true}},"prototype":{"x":1}}}'
        ) as Record<string, unknown>
        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: raw,
            dependencies: [file],
        } as never)

        const config = await loadHedhopConfig(dir, 'build', 'production')
        expect(config.server.port).toBe(9001)
        expect(({} as Record<string, unknown>).polluted).toBeUndefined()
        expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined()
        expect(Object.prototype.hasOwnProperty.call(config, 'constructor')).toBe(false)
        expect(Object.prototype.hasOwnProperty.call(config, 'prototype')).toBe(false)
        expect(Object.prototype.hasOwnProperty.call(config.server, 'constructor')).toBe(false)
        expect(Object.prototype.hasOwnProperty.call(config.server, 'prototype')).toBe(false)
        const vite = config.vite as Record<string, unknown>
        expect(Object.keys(vite)).toEqual([])
        expect(Object.prototype.hasOwnProperty.call(vite, 'constructor')).toBe(false)
        expect(Object.prototype.hasOwnProperty.call(vite, 'prototype')).toBe(false)
        expect((Object.getPrototypeOf(vite) as Record<string, unknown>).polluted).toBeUndefined()
    })
})
