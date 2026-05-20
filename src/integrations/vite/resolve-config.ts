import type { UserConfig } from 'vite'
import type { Hedhop } from '../../config/load.ts'
import {
    DEFAULT_SSR_TIMEOUT_MS,
    DEV_CLIENT_ENTRY_SHORT_PATH,
    DEV_CLIENT_ENTRY_VIRTUAL_PATH,
} from '../../shared/constants/index.ts'
import { entry } from './entries.ts'

type BuildOutput = NonNullable<NonNullable<NonNullable<UserConfig['build']>['rolldownOptions']>['output']>

type OutputItem = Exclude<BuildOutput, readonly unknown[]>

type EnvironmentRolldownOptions = {
    input?: Record<string, string>
    output?: OutputItem | OutputItem[]
}

type EnvironmentConfig = {
    [key: string]: unknown
    build?: {
        rolldownOptions?: EnvironmentRolldownOptions
        rollupOptions?: EnvironmentRolldownOptions
    }
}

const OPAQUE_BUILD_OUTPUT: Partial<OutputItem> = {
    entryFileNames: 'assets/[hash:12].js',
    chunkFileNames: 'assets/[hash:12].js',
    assetFileNames: 'assets/[hash:12][extname]',
    hashCharacters: 'hex',
}

const SERVER_ENTRY_OUTPUT: Partial<OutputItem> = {
    entryFileNames: '[name].js',
}

type HedhopUserViteConfig = Omit<UserConfig, 'environments'> & {
    environments?: Record<string, EnvironmentConfig>
}

type SsrNoExternal = NonNullable<UserConfig['ssr']>['noExternal']

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const applyOutputDefaults = (
    output: OutputItem | OutputItem[] | undefined,
    defaults: Partial<OutputItem>
): OutputItem | OutputItem[] => {
    const apply = (value: Partial<OutputItem>): OutputItem => ({ ...defaults, ...value })
    if (Array.isArray(output)) {
        return output.map((item) => (isRecord(item) ? apply(item) : item))
    }
    if (isRecord(output)) return apply(output)
    return apply({})
}

const withEntry = (
    environment: EnvironmentConfig | undefined,
    entryPath: string,
    outputDefaults?: Partial<OutputItem>
): EnvironmentConfig => {
    const current = environment ?? {}
    const build = current.build ?? {}
    const { rollupOptions: legacyRollupOptions, ...buildRest } = build
    const rolldownOptions = build.rolldownOptions ?? legacyRollupOptions ?? {}
    const resolvedOutput = outputDefaults
        ? applyOutputDefaults(rolldownOptions.output, outputDefaults)
        : rolldownOptions.output
    return {
        ...current,
        build: {
            ...buildRest,
            rolldownOptions: {
                ...rolldownOptions,
                input: { index: entryPath },
                ...(resolvedOutput !== undefined ? { output: resolvedOutput } : {}),
            },
        },
    }
}

const toStringList = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
    if (typeof value === 'string') return [value]
    return []
}

const mergeUnique = (current: unknown, additions: readonly string[]): string[] =>
    Array.from(new Set([...toStringList(current), ...additions]))

const mergeNoExternal = (
    current: SsrNoExternal,
    additions: readonly string[]
): SsrNoExternal => {
    if (current === true) return true
    const existing: (string | RegExp)[] = current === undefined
        ? []
        : Array.isArray(current)
            ? [...current]
            : [current]
    for (const addition of additions) {
        if (!existing.includes(addition)) existing.push(addition)
    }
    return existing
}

const createHedhopDefine = (config: Hedhop, nodeEnv: 'development' | 'production'): Record<string, string> => ({
    'process.env.NODE_ENV': JSON.stringify(nodeEnv),
    '__HEDHOP_DEBUG__': JSON.stringify(config.debug ?? false),
    '__HEDHOP_TRAILING_SLASH__': JSON.stringify(config.routing.trailingSlash),
    '__HEDHOP_BASE__': JSON.stringify(config.routing.base),
    '__HEDHOP_STREAMING__': JSON.stringify(config.streaming),
    '__HEDHOP_SSR_TIMEOUT__': JSON.stringify(config.server.ssrTimeout),
    '__HEDHOP_SSR_TIMEOUT_DEFAULT__': JSON.stringify(DEFAULT_SSR_TIMEOUT_MS),
    '__HEDHOP_CSP_MODE__': JSON.stringify(config.security.csp),
    '__HEDHOP_ALLOWED_ORIGINS__': JSON.stringify(config.security.allowedOrigins),
    '__HEDHOP_TRUST_SAME_SITE__': JSON.stringify(config.security.trustSameSite),
    '__HEDHOP_EXEMPT_PATHS__': JSON.stringify(config.security.exemptPaths),
    '__HEDHOP_DEV_CLIENT_ENTRY_SHORT_PATH__': JSON.stringify(DEV_CLIENT_ENTRY_SHORT_PATH),
    '__HEDHOP_DEV_CLIENT_ENTRY_VIRTUAL_PATH__': JSON.stringify(DEV_CLIENT_ENTRY_VIRTUAL_PATH),
})

const resolveEnvironments = (userEnvironments: Record<string, EnvironmentConfig>) => ({
    ...userEnvironments,
    rsc: withEntry(userEnvironments.rsc, entry('rsc.tsx'), SERVER_ENTRY_OUTPUT),
    ssr: withEntry(userEnvironments.ssr, entry('ssr.tsx'), SERVER_ENTRY_OUTPUT),
    client: withEntry(userEnvironments.client, entry('client.tsx')),
})

const mergeTopLevelOutputs = (
    rootOutput: OutputItem | OutputItem[] | undefined,
    hedhopOutput: OutputItem | OutputItem[] | undefined
): OutputItem | OutputItem[] | undefined => {
    if (isRecord(rootOutput) && isRecord(hedhopOutput)) {
        return { ...rootOutput, ...hedhopOutput }
    }
    return hedhopOutput ?? rootOutput
}

const resolveBuildConfig = (
    userVite: HedhopUserViteConfig,
    userConfig: UserConfig,
    hedhopConfig: Hedhop
) => {
    const userBuild = userVite.build ?? {}
    const { rollupOptions: legacyRollupOptions, ...userBuildRest } = userBuild
    const userRolldownOptions = userBuild.rolldownOptions ?? legacyRollupOptions ?? {}
    const rootBuild = userConfig.build
    const rootRolldownOptions = rootBuild?.rolldownOptions ?? rootBuild?.rollupOptions
    const output = mergeTopLevelOutputs(rootRolldownOptions?.output, userRolldownOptions.output)
    return {
        ...userBuildRest,
        target: userBuildRest.target ?? userConfig.build?.target ?? 'esnext',
        minify: userBuildRest.minify ?? userConfig.build?.minify ?? !hedhopConfig.debug,
        rolldownOptions: {
            ...userRolldownOptions,
            output: applyOutputDefaults(output, OPAQUE_BUILD_OUTPUT),
        },
    }
}

const resolveOptimizeDeps = (userVite: HedhopUserViteConfig) => ({
    ...(userVite.optimizeDeps ?? {}),
    include: mergeUnique(userVite.optimizeDeps?.include, ['hedhop > zod']),
    exclude: mergeUnique(userVite.optimizeDeps?.exclude, ['hedhop']),
})

const resolveSsrConfig = (userVite: HedhopUserViteConfig) => ({
    ...(userVite.ssr ?? {}),
    noExternal: mergeNoExternal(userVite.ssr?.noExternal, ['hedhop', 'react-server-dom-webpack']),
    optimizeDeps: {
        ...(userVite.ssr?.optimizeDeps ?? {}),
        exclude: mergeUnique(userVite.ssr?.optimizeDeps?.exclude, ['hedhop']),
    },
})

const resolveDefineConfig = (
    userVite: HedhopUserViteConfig,
    hedhopConfig: Hedhop,
    nodeEnv: 'development' | 'production'
) => ({
    ...(userVite.define ?? {}),
    ...createHedhopDefine(hedhopConfig, nodeEnv),
})

const resolveServerConfig = (
    userServer: NonNullable<HedhopUserViteConfig['server']>,
    userConfig: UserConfig,
    hedhopConfig: Hedhop
) => ({
    ...userServer,
    port: userServer.port ?? userConfig.server?.port ?? hedhopConfig.server.port,
    host: userServer.host ?? userConfig.server?.host ?? hedhopConfig.server.host,
    hmr: hedhopConfig.hmr === false
        ? false
        : (userServer.hmr ?? userConfig.server?.hmr ?? { overlay: true }),
})

export const resolveViteConfig = (
    hedhopConfig: Hedhop,
    userConfig: UserConfig,
    env?: { command?: 'build' | 'serve' }
): UserConfig => {
    const userVite = (hedhopConfig.vite ?? {}) as HedhopUserViteConfig
    const nodeEnv = env?.command === 'serve'
        ? 'development'
        : env?.command === 'build'
            ? 'production'
            : hedhopConfig.debug
                ? 'development'
                : 'production'
    const userEnvironments = userVite.environments ?? {}
    const userServer = userVite.server ?? {}

    return {
        ...userVite,
        environments: resolveEnvironments(userEnvironments),
        build: resolveBuildConfig(userVite, userConfig, hedhopConfig),
        optimizeDeps: resolveOptimizeDeps(userVite),
        ssr: resolveSsrConfig(userVite),
        define: resolveDefineConfig(userVite, hedhopConfig, nodeEnv),
        // no self-alias for 'hedhop': it would win the config merge and silently point back to dist
        server: resolveServerConfig(userServer, userConfig, hedhopConfig),
    }
}
