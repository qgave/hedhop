import { existsSync } from 'node:fs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ZodIssue } from 'zod'
import {
    HedhopConfigError,
    defaults,
    parseConfig,
    type Env,
    type ResolvedConfig,
} from './schema.ts'

export type Hedhop = ResolvedConfig

export interface LoadedHedhopConfig {
    config: Hedhop
    configFile?: string
    dependencies: string[]
}

type DeepPartial<T> = T extends object
    ? { [P in keyof T]?: DeepPartial<T[P]> }
    : T

const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

const isMergeableRecord = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    if (Object.prototype.toString.call(value) !== '[object Object]') return false
    const proto = Object.getPrototypeOf(value)
    return proto === null || proto.constructor === Object
}

const deepMerge = <T extends Record<string, unknown>>(target: T, source: DeepPartial<T>): T => {
    const result = { ...target } as Record<string, unknown>

    for (const key of Object.keys(source)) {
        if (FORBIDDEN_MERGE_KEYS.has(key)) continue
        const sourceValue = (source as Record<string, unknown>)[key]
        if (sourceValue === undefined) continue
        const targetValue = Object.prototype.hasOwnProperty.call(target, key)
            ? (target as Record<string, unknown>)[key]
            : undefined
        if (isMergeableRecord(sourceValue)) {
            result[key] = isMergeableRecord(targetValue)
                ? deepMerge(targetValue, sourceValue)
                : deepMerge({}, sourceValue)
        } else {
            result[key] = sourceValue
        }
    }

    return result as T
}

const createConfigError = (
    file: string | undefined,
    message: string,
    path: (string | number)[] = []
): HedhopConfigError =>
    new HedhopConfigError(
        [{ code: 'custom', path, message } as unknown as ZodIssue],
        file
    )

const CONFIG_FILES = [
    'hedhop.config.ts',
    'hedhop.config.mts',
    'hedhop.config.js',
    'hedhop.config.mjs',
    'hedhop.config.cjs',
    'hedhop.config.cts',
]

const findHedhopConfigFile = (root: string): string | undefined =>
    CONFIG_FILES
        .map((file) => path.join(root, file))
        .find((file) => existsSync(file))

const isViteUnavailable = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') return false
    const code = (error as { code?: unknown }).code
    const message = String((error as { message?: unknown }).message ?? '')
    return (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') &&
        /(?:cannot find package ['"]?vite['"]?|module ['"]?vite['"]?)/i.test(message)
}

const importConfigFileNatively = async (configFile: string, env: Env): Promise<unknown> => {
    // cache-busting query so config edits get picked up; Node >= 22.18 strips erasable TS natively
    const specifier = `${pathToFileURL(configFile).href}?hedhop=${Date.now()}`
    const module = await import(specifier) as { default?: unknown }
    const exported = module.default ?? module
    return typeof exported === 'function'
        ? await (exported as (value: Env) => unknown)(env)
        : exported
}

const resolveLoadedRaw = (
    raw: unknown,
    configPath: string,
    env: Env,
    base: Hedhop
): Hedhop => {
    if (!isPlainObject(raw)) {
        throw createConfigError(configPath, 'hedhop.config.ts must export a plain object.')
    }

    const rawEnv = raw.env
    let modeOverrides: Record<string, unknown> | undefined
    if (rawEnv !== undefined) {
        if (!isPlainObject(rawEnv)) {
            throw createConfigError(
                configPath,
                '`env` must be an object mapping mode names to partial config objects.',
                ['env']
            )
        }
        if (Object.prototype.hasOwnProperty.call(rawEnv, env.mode)) {
            const candidate = rawEnv[env.mode]
            if (candidate !== undefined) {
                if (!isPlainObject(candidate)) {
                    throw createConfigError(
                        configPath,
                        `Mode override \`env.${env.mode}\` must be a partial config object.`,
                        ['env', env.mode]
                    )
                }
                modeOverrides = candidate
            }
        }
    }

    const merged = deepMerge(base as unknown as Record<string, unknown>, raw)
    const finalConfig = modeOverrides
        ? deepMerge(merged, modeOverrides as DeepPartial<Record<string, unknown>>)
        : merged

    return parseConfig(finalConfig, configPath)
}

export const loadHedhopConfigWithMeta = async (
    root: string,
    command: 'build' | 'serve',
    mode: string
): Promise<LoadedHedhopConfig> => {
    const env: Env = { command, mode }
    const base = defaults(env)
    const configFile = findHedhopConfigFile(root)

    if (!configFile) {
        return { config: base, dependencies: [] }
    }

    let loadConfigFromFile: (typeof import('vite'))['loadConfigFromFile'] | null = null
    try {
        loadConfigFromFile = (await import('vite')).loadConfigFromFile
    } catch (error) {
        if (!isViteUnavailable(error)) throw error
    }

    if (!loadConfigFromFile) {
        const raw = await importConfigFileNatively(configFile, env)
        return {
            config: resolveLoadedRaw(raw, configFile, env, base),
            configFile,
            dependencies: [configFile],
        }
    }

    const result = await loadConfigFromFile({ command, mode }, configFile, root)
    if (!result) {
        return { config: base, configFile, dependencies: [configFile] }
    }

    return {
        config: resolveLoadedRaw(result.config, result.path, env, base),
        configFile,
        dependencies: result.dependencies ?? [configFile],
    }
}

export const loadHedhopConfig = async (
    root: string,
    command: 'build' | 'serve',
    mode: string
): Promise<Hedhop> => (await loadHedhopConfigWithMeta(root, command, mode)).config

const RUNTIME_CONFIG_SEGMENTS = ['dist', '.hedhop', 'runtime-config.json'] as const

const runtimeConfigPath = (root: string): string =>
    path.join(root, ...RUNTIME_CONFIG_SEGMENTS)

const selectRuntimeConfig = (config: Hedhop): Record<string, unknown> => ({
    debug: config.debug,
    hmr: config.hmr,
    streaming: config.streaming,
    routing: config.routing,
    server: config.server,
    security: config.security,
})

export const writeRuntimeConfig = async (root: string, config: Hedhop): Promise<string> => {
    const file = runtimeConfigPath(root)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(selectRuntimeConfig(config), null, 2)}\n`, 'utf8')
    return file
}

/** Config for production `start`: reads the generated runtime config when present; falls back to the normal loader. */
export const loadRuntimeConfig = async (root: string, mode = 'production'): Promise<Hedhop> => {
    const file = runtimeConfigPath(root)
    if (existsSync(file)) {
        try {
            const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown
            return parseConfig(parsed, file)
        } catch {
            // stale/corrupt generated file: fall back to the source config
        }
    }
    return loadHedhopConfig(root, 'build', mode)
}
