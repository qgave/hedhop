import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfigFromFile, type Plugin } from 'vite'
import type { Hedhop } from '../../../src/config/load'
import { defaults } from '../../../src/config/schema'
import { createHedhopConfigPlugin } from '../../../src/integrations/vite/config-plugin'
import { hedhop } from '../../../src/integrations/vite/plugin'
import { resolveViteConfig } from '../../../src/integrations/vite/resolve-config'
import {
    DEFAULT_SSR_TIMEOUT_MS,
    DEV_CLIENT_ENTRY_SHORT_PATH,
    DEV_CLIENT_ENTRY_VIRTUAL_PATH,
} from '../../../src/shared/constants/index'

const { getPluginApiMock, rscMock, reactMock, actionManifestMock } = vi.hoisted(() => ({
    getPluginApiMock: vi.fn(),
    rscMock: vi.fn((options?: unknown) => [{ name: 'mock:rsc', options }]),
    reactMock: vi.fn(() => [{ name: 'mock:react' }]),
    actionManifestMock: vi.fn(),
}))

vi.mock('@vitejs/plugin-rsc', () => ({
    default: rscMock,
    getPluginApi: getPluginApiMock,
}))

vi.mock('@vitejs/plugin-react', () => ({
    default: reactMock,
}))

vi.mock('../../../src/integrations/vite/action-manifest', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/integrations/vite/action-manifest')>()
    actionManifestMock.mockImplementation(actual.actionManifestPlugin)
    return { ...actual, actionManifestPlugin: actionManifestMock }
})

vi.mock('vite', async (importOriginal) => {
    const actual = await importOriginal<typeof import('vite')>()
    return { ...actual, loadConfigFromFile: vi.fn() }
})

const tempDirs: string[] = []
const originalActionsKey = process.env.HEDHOP_ACTIONS_KEY

afterEach(async () => {
    if (originalActionsKey === undefined) delete process.env.HEDHOP_ACTIONS_KEY
    else process.env.HEDHOP_ACTIONS_KEY = originalActionsKey
    vi.mocked(loadConfigFromFile).mockReset()
    getPluginApiMock.mockReset()
    rscMock.mockClear()
    reactMock.mockClear()
    actionManifestMock.mockClear()
    await Promise.all(
        tempDirs.splice(0).map((dir) => fs.promises.rm(dir, { recursive: true, force: true }))
    )
})

const createTempDir = async (): Promise<string> => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hedhop-vite-config-'))
    tempDirs.push(dir)
    return dir
}

const writeConfigFile = async (dir: string): Promise<string> => {
    const file = path.join(dir, 'hedhop.config.mjs')
    await fs.promises.writeFile(file, 'export default {}')
    return file
}

type Hook = (this: unknown, ...args: unknown[]) => unknown

const invokeHook = async (
    plugin: Plugin,
    name: string,
    context: unknown,
    ...args: unknown[]
): Promise<unknown> => {
    const hook = (plugin as unknown as Record<string, unknown>)[name]
    if (typeof hook !== 'function') throw new Error(`missing ${name} hook`)
    return await (hook as Hook).apply(context, args)
}

const baseConfig = (overrides: Partial<Hedhop> = {}): Hedhop => ({
    ...defaults({ command: 'serve', mode: 'development' }),
    ...overrides,
})

type ResolvedOutput = {
    entryFileNames?: string
    chunkFileNames?: string
    assetFileNames?: string
    hashCharacters?: string
}

type ResolvedEnvironments = Record<string, {
    build?: {
        rolldownOptions?: {
            input?: { index?: string }
            output?: ResolvedOutput | ResolvedOutput[]
        }
        rollupOptions?: unknown
    }
}>

type ResolvedBuild = {
    rolldownOptions?: { output?: ResolvedOutput | ResolvedOutput[] }
    rollupOptions?: unknown
}

describe('resolveViteConfig', () => {
    it('wires the three runtime entries and preserves user environment options', () => {
        const config = baseConfig({
            debug: false,
            vite: {
                environments: {
                    client: { custom: true },
                },
            },
        })
        const resolved = resolveViteConfig(config, {})

        const environments = resolved.environments as ResolvedEnvironments
        expect(environments.rsc.build?.rolldownOptions?.input?.index).toMatch(/\/entries\/rsc\.tsx$/)
        expect(environments.ssr.build?.rolldownOptions?.input?.index).toMatch(/\/entries\/ssr\.tsx$/)
        expect(environments.client.build?.rolldownOptions?.input?.index).toMatch(/\/entries\/client\.tsx$/)
        expect(environments.rsc.build?.rollupOptions).toBeUndefined()
        expect(environments.ssr.build?.rollupOptions).toBeUndefined()
        expect(environments.client.build?.rollupOptions).toBeUndefined()
        expect((environments.client as { custom?: boolean }).custom).toBe(true)
    })

    it('uses opaque hash-only client assets and keeps server entry filenames stable', () => {
        const resolved = resolveViteConfig(baseConfig(), {})
        const build = resolved.build as ResolvedBuild
        expect(build.rollupOptions).toBeUndefined()
        expect(build.rolldownOptions?.output).toEqual({
            entryFileNames: 'assets/[hash:12].js',
            chunkFileNames: 'assets/[hash:12].js',
            assetFileNames: 'assets/[hash:12][extname]',
            hashCharacters: 'hex',
        })

        const environments = resolved.environments as ResolvedEnvironments
        expect(environments.rsc.build?.rolldownOptions?.output).toEqual({
            entryFileNames: '[name].js',
        })
        expect(environments.ssr.build?.rolldownOptions?.output).toEqual({
            entryFileNames: '[name].js',
        })
        expect(environments.client.build?.rolldownOptions?.output).toBeUndefined()
    })

    it('preserves explicit user output names and applies defaults to partial output configs', () => {
        const config = baseConfig({
            vite: {
                build: {
                    rollupOptions: {
                        output: {
                            entryFileNames: 'custom/[name].js',
                            chunkFileNames: 'custom/[name]-[hash].js',
                        },
                    },
                },
                environments: {
                    client: {
                        build: {
                            rolldownOptions: {
                                output: { assetFileNames: 'custom-assets/[name][extname]' },
                            },
                        },
                    },
                    ssr: {
                        build: {
                            rollupOptions: {
                                output: { entryFileNames: 'custom-server/[name].js' },
                            },
                        },
                    },
                },
            },
        })
        const resolved = resolveViteConfig(config, {
            build: {
                rollupOptions: {
                    output: {
                        entryFileNames: 'root/[name].js',
                        assetFileNames: 'root-assets/[name][extname]',
                    },
                },
            },
        })
        const build = resolved.build as ResolvedBuild
        expect(build.rollupOptions).toBeUndefined()
        expect(build.rolldownOptions?.output).toEqual({
            entryFileNames: 'custom/[name].js',
            chunkFileNames: 'custom/[name]-[hash].js',
            assetFileNames: 'root-assets/[name][extname]',
            hashCharacters: 'hex',
        })

        const environments = resolved.environments as ResolvedEnvironments
        expect(environments.client.build?.rolldownOptions?.output).toEqual({
            assetFileNames: 'custom-assets/[name][extname]',
        })
        expect(environments.ssr.build?.rolldownOptions?.output).toEqual({
            entryFileNames: 'custom-server/[name].js',
        })
        expect(environments.ssr.build?.rollupOptions).toBeUndefined()

        const arrayResolved = resolveViteConfig(
            baseConfig({
                vite: {
                    build: {
                        rolldownOptions: {
                            output: [
                                { entryFileNames: 'first/[name].js' },
                                { chunkFileNames: 'second/[name]-[hash].js' },
                            ],
                        },
                    },
                },
            }),
            {}
        )
        expect((arrayResolved.build as ResolvedBuild).rolldownOptions?.output).toEqual([
            {
                entryFileNames: 'first/[name].js',
                chunkFileNames: 'assets/[hash:12].js',
                assetFileNames: 'assets/[hash:12][extname]',
                hashCharacters: 'hex',
            },
            {
                entryFileNames: 'assets/[hash:12].js',
                chunkFileNames: 'second/[name]-[hash].js',
                assetFileNames: 'assets/[hash:12][extname]',
                hashCharacters: 'hex',
            },
        ])
    })

    it('derives build, optimizeDeps, ssr, define and server options from the Hedhop config', () => {
        const base = baseConfig({
            debug: true,
            hmr: false,
            vite: {
                optimizeDeps: { include: ['user-included'], exclude: ['user-excluded'] },
                ssr: { noExternal: ['user-external'], optimizeDeps: { exclude: ['user-ssr-excluded'] } },
                define: { __USER__: JSON.stringify('yes') },
                server: { hmr: false },
            },
        })
        const config: Hedhop = {
            ...base,
            routing: { ...base.routing, base: '/app', trailingSlash: 'add' },
            security: { ...base.security, csp: 'enforce' },
            server: { ...base.server, ssrTimeout: 12000 },
        }
        const resolved = resolveViteConfig(config, { server: { port: 5000 } })

        expect(resolved.build?.target).toBe('esnext')
        expect(resolved.build?.minify).toBe(false)
        expect((resolved.optimizeDeps as { include?: string[] }).include).toEqual(['user-included', 'hedhop > zod'])
        expect((resolved.optimizeDeps as { exclude?: string[] }).exclude).toEqual(['user-excluded', 'hedhop'])
        expect((resolved.ssr as { noExternal?: string[] }).noExternal).toEqual([
            'user-external',
            'hedhop',
            'react-server-dom-webpack',
        ])
        expect((resolved.ssr as { optimizeDeps?: { exclude?: string[] } }).optimizeDeps?.exclude).toEqual([
            'user-ssr-excluded',
            'hedhop',
        ])
        const define = resolved.define as Record<string, string>
        expect(define.__USER__).toBe('"yes"')
        expect(define.__HEDHOP_DEBUG__).toBe('true')
        expect(define.__HEDHOP_STREAMING__).toBe('true')
        expect(define.__HEDHOP_TRAILING_SLASH__).toBe('"add"')
        expect(define.__HEDHOP_BASE__).toBe('"/app"')
        expect(define.__HEDHOP_SSR_TIMEOUT__).toBe('12000')
        expect(define.__HEDHOP_SSR_TIMEOUT_DEFAULT__).toBe(JSON.stringify(DEFAULT_SSR_TIMEOUT_MS))
        expect(define.__HEDHOP_CSP_MODE__).toBe('"enforce"')
        expect(define['process.env.NODE_ENV']).toBe('"development"')
        const builtConfig = resolveViteConfig(
            baseConfig({ debug: false, security: { csp: 'enforce', allowedOrigins: ['https://app.test'], trustSameSite: true, exemptPaths: ['/api/webhook'] } }),
            {},
            { command: 'build' }
        )
        expect((builtConfig.define as Record<string, string>)['process.env.NODE_ENV']).toBe('"production"')
        expect(define.__HEDHOP_DEV_CLIENT_ENTRY_SHORT_PATH__).toBe(
            JSON.stringify(DEV_CLIENT_ENTRY_SHORT_PATH)
        )
        expect(define.__HEDHOP_DEV_CLIENT_ENTRY_VIRTUAL_PATH__).toBe(
            JSON.stringify(DEV_CLIENT_ENTRY_VIRTUAL_PATH)
        )
        expect(resolved.server?.port).toBe(5000)
        expect(resolved.server?.hmr).toBe(false)
    })

    it('defaults hmr to the Vite overlay and preserves an explicit user server.hmr', () => {
        const defaultHmr = resolveViteConfig(baseConfig({ hmr: true }), {})
        expect(defaultHmr.server?.hmr).toEqual({ overlay: true })

        const explicitHmr = resolveViteConfig(
            baseConfig({ hmr: true, vite: { server: { hmr: { overlay: false } } } }),
            {}
        )
        expect(explicitHmr.server?.hmr).toEqual({ overlay: false })

        const disabledHmr = resolveViteConfig(
            baseConfig({ hmr: false, vite: { server: { hmr: { overlay: true } } } }),
            {}
        )
        expect(disabledHmr.server?.hmr).toBe(false)

        const rootConfigHmr = resolveViteConfig(
            baseConfig({ hmr: true }),
            { server: { hmr: { overlay: false } } }
        )
        expect(rootConfigHmr.server?.hmr).toEqual({ overlay: false })
    })

    it('honors explicit build target and minify overrides from hedhop.vite', () => {
        const resolved = resolveViteConfig(
            baseConfig({
                debug: true,
                vite: { build: { target: 'es2022', minify: 'esbuild' } },
            }),
            {}
        )
        expect(resolved.build?.target).toBe('es2022')
        expect(resolved.build?.minify).toBe('esbuild')
    })

    it('honors explicit build target and minify from the root vite config', () => {
        const resolved = resolveViteConfig(
            baseConfig({ debug: false }),
            { build: { target: 'es2022', minify: false } }
        )
        expect(resolved.build?.target).toBe('es2022')
        expect(resolved.build?.minify).toBe(false)

        const hedhopPrecedence = resolveViteConfig(
            baseConfig({
                debug: false,
                vite: { build: { target: 'es2021', minify: 'esbuild' } },
            }),
            { build: { target: 'es2022', minify: false } }
        )
        expect(hedhopPrecedence.build?.target).toBe('es2021')
        expect(hedhopPrecedence.build?.minify).toBe('esbuild')
    })

    it('does not inject a hedhop alias', () => {
        const resolved = resolveViteConfig(baseConfig(), {})
        expect(resolved.resolve?.alias).toBeUndefined()
    })

    it('resolves server port and host with explicit userServer precedence', () => {
        const config = baseConfig({
            vite: { server: { port: 4321, host: '0.0.0.0' } },
        })
        const resolved = resolveViteConfig(config, {
            server: { port: 5000, host: 'localhost' },
        })
        expect(resolved.server?.port).toBe(4321)
        expect(resolved.server?.host).toBe('0.0.0.0')

        const fallback = resolveViteConfig(baseConfig(), {
            server: { port: 5173, host: '0.0.0.0' },
        })
        expect(fallback.server?.port).toBe(5173)
        expect(fallback.server?.host).toBe('0.0.0.0')
    })

    it('preserves ssr.noExternal: true instead of treating it as an array', () => {
        const config = baseConfig({
            vite: { ssr: { noExternal: true } },
        })
        const resolved = resolveViteConfig(config, {})
        expect((resolved.ssr as { noExternal?: unknown }).noExternal).toBe(true)
    })

    it('tolerates non-array dependency list values', () => {
        const config = baseConfig({
            vite: {
                optimizeDeps: { include: 'user-included' as never, exclude: undefined },
                ssr: {
                    noExternal: 'user-external',
                    optimizeDeps: { exclude: 'user-ssr-excluded' as never },
                },
            },
        })
        const resolved = resolveViteConfig(config, {})
        expect((resolved.optimizeDeps as { include?: string[] }).include).toEqual([
            'user-included',
            'hedhop > zod',
        ])
        expect((resolved.optimizeDeps as { exclude?: string[] }).exclude).toEqual(['hedhop'])
        expect((resolved.ssr as { noExternal?: unknown }).noExternal).toEqual([
            'user-external',
            'hedhop',
            'react-server-dom-webpack',
        ])
        expect((resolved.ssr as { optimizeDeps?: { exclude?: string[] } }).optimizeDeps?.exclude).toEqual([
            'user-ssr-excluded',
            'hedhop',
        ])
    })
})

describe('hedhop vite plugin composition', () => {
    it('overrides loaded config debug with options.debug', async () => {
        const dir = await createTempDir()
        const file = await writeConfigFile(dir)
        const onLoaded = vi.fn()
        const plugin = createHedhopConfigPlugin({ debug: false }, onLoaded)

        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { debug: true },
            dependencies: [file],
        } as never)
        const disabled = await invokeHook(
            plugin,
            'config',
            undefined,
            { root: dir },
            { command: 'serve', mode: 'development' }
        ) as { define?: Record<string, string> }
        expect(onLoaded).toHaveBeenCalledWith(expect.objectContaining({ debug: false }))
        expect(disabled.define?.__HEDHOP_DEBUG__).toBe('false')

        vi.mocked(loadConfigFromFile).mockResolvedValue({
            path: file,
            config: { debug: false },
            dependencies: [file],
        } as never)
        const enabledPlugin = createHedhopConfigPlugin({ debug: true })
        const enabled = await invokeHook(
            enabledPlugin,
            'config',
            undefined,
            { root: dir },
            { command: 'serve', mode: 'development' }
        ) as { define?: Record<string, string> }
        expect(enabled.define?.__HEDHOP_DEBUG__).toBe('true')
    })

    it('passes HEDHOP_ACTIONS_KEY to plugin-rsc as defineEncryptionKey', () => {
        delete process.env.HEDHOP_ACTIONS_KEY
        rscMock.mockClear()
        hedhop()
        expect(rscMock).toHaveBeenLastCalledWith({})

        process.env.HEDHOP_ACTIONS_KEY = 'test-actions-key'
        rscMock.mockClear()
        hedhop()
        expect(rscMock).toHaveBeenLastCalledWith({
            defineEncryptionKey: 'process.env.HEDHOP_ACTIONS_KEY',
        })
    })

    it('omits the boundary validator plugin when validateBoundaries is false', () => {
        expect(hedhop().map((plugin) => plugin.name)).toContain('hedhop:boundary-validator')
        expect(
            hedhop({ validateBoundaries: false }).map((plugin) => plugin.name)
        ).not.toContain('hedhop:boundary-validator')
    })

    it('forwards pagesDir to the action manifest plugin', () => {
        const plugins = hedhop({ pagesDir: 'views' })
        expect(actionManifestMock).toHaveBeenCalledTimes(1)
        expect(actionManifestMock).toHaveBeenCalledWith({ pagesDir: 'views' })
        expect(plugins.map((plugin) => plugin.name)).toContain('hedhop:action-manifest')
    })
})
