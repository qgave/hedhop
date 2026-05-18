import { z } from 'zod'
import { DEFAULT_SSR_TIMEOUT_MS } from '../shared/constants/index.ts'
import { compileExemptPath } from '../shared/utils/exempt-path.ts'

export type Env = {
    mode: string
    command: 'build' | 'serve'
}

const ROUTING_BASE_MESSAGE =
    'routing.base must start with "/" and be a normalized absolute path without "//", query/hash, whitespace/control characters, backslashes, or "."/".." segments'

const isValidRoutingBase = (base: string): boolean => {
    if (!base.startsWith('/') || base.includes('//')) return false
    if (/[\s\u0000-\u001f\u007f]/.test(base)) return false
    if (/[?#\\]/.test(base)) return false
    return base.split('/').every((segment) => segment !== '.' && segment !== '..')
}

const routingSchema = z.object({
    base: z.string().startsWith('/').refine(isValidRoutingBase, {
        message: ROUTING_BASE_MESSAGE,
    }).default('/'),
    trailingSlash: z.union([
        z.boolean(),
        z.enum(['remove', 'add', 'preserve']),
    ]).default(false),
}).strict()

const isValidOriginEntry = (value: string): boolean => {
    try {
        const url = new URL(value)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
        if (url.username || url.password) return false
        if (url.pathname !== '/' || url.search || url.hash) return false
        return true
    } catch {
        return false
    }
}

const isValidExemptPath = (value: string): boolean => compileExemptPath(value) !== null

const serverSchema = z.object({
    port: z.number().int().min(1).max(65535).default(7105),
    host: z.string().default('127.0.0.1'),
    ssrTimeout: z.number().int().min(1000).max(120000).default(DEFAULT_SSR_TIMEOUT_MS),
    /** Trust `X-Forwarded-Proto` when running behind a trusted TLS-terminating proxy. */
    trustProxy: z.boolean().default(false),
    /** Maximum request body size accepted by the Node adapter and form actions. */
    maxBodySize: z.number().int().min(1).max(1024 * 1024 * 1024).default(1024 * 1024),
    warmup: z.union([
        z.boolean(),
        z.array(z.string().startsWith('/')),
    ]).default(false),
}).strict()

const securitySchema = z.object({
    csp: z.enum(['report-only', 'enforce', 'off']).default('report-only'),
    allowedOrigins: z.array(
        z.string().refine(isValidOriginEntry, {
            message: 'allowedOrigins entries must be absolute http(s) origins without a path, query, hash or userinfo',
        })
    ).default([]),
    trustSameSite: z.boolean().default(false),
    exemptPaths: z.array(
        z.string().refine(isValidExemptPath, {
            message: 'exemptPaths entries must be absolute paths (optionally ending with /*) without query, hash, whitespace or traversal segments',
        })
    ).default([]),
}).strict()

const routingDefaults = routingSchema.parse({})
const serverDefaults = serverSchema.parse({})
const securityDefaults = securitySchema.parse({})

const hedhopSchema = z.object({
    debug: z.boolean().optional(),
    hmr: z.boolean().optional(),
    streaming: z.boolean().default(true),
    routing: routingSchema.default(routingDefaults),
    server: serverSchema.default(serverDefaults),
    security: securitySchema.default(securityDefaults),
    /** Escape hatch merged into the Vite config returned by the plugin. */
    vite: z.record(z.string(), z.unknown()).optional(),
    /** Per-mode overrides: { development: {...}, production: {...} } */
    env: z.record(z.string(), z.unknown()).optional(),
}).strict()

export type HedhopConfig = z.input<typeof hedhopSchema>
export type ResolvedConfig = z.output<typeof hedhopSchema>
export type Routing = z.input<typeof routingSchema>
export type ServerConfig = z.input<typeof serverSchema>
export type SecurityConfig = z.input<typeof securitySchema>

export class HedhopConfigError extends Error {
    readonly code = 'HEDHOP_E1001'
    readonly issues: z.ZodIssue[]
    readonly file?: string

    constructor(issues: z.ZodIssue[], file?: string) {
        const details = issues
            .map((issue) => {
                if (issue.code === 'unrecognized_keys') {
                    const keys = issue.keys ?? []
                    return `  -> ${keys.join(', ')}: Unrecognized key(s)`
                }
                return `  -> ${issue.path.join('.') || '(root)'}: ${issue.message}`
            })
            .join('\n')
        super(
            `[HEDHOP_E1001] hedhop.config.ts is invalid\n\n${details}` +
            (file ? `\n\n  File: ${file}` : '') +
            '\n  Docs: https://github.com/qgave/hedhop/blob/main/docs/ERRORS.md\n'
        )
        this.issues = issues
        this.file = file
        this.name = 'HedhopConfigError'
    }
}

export const parseConfig = (config: unknown, file?: string): ResolvedConfig => {
    const result = hedhopSchema.safeParse(config)
    if (result.success) return result.data
    throw new HedhopConfigError(result.error.issues, file)
}

export const defaults = (env: Env): ResolvedConfig => {
    const dev = env.command === 'serve'
    return parseConfig({ debug: dev, hmr: dev, server: { warmup: dev } })
}

export const defineConfig = (config: HedhopConfig): HedhopConfig => {
    const base = config.routing?.base
    if (base !== undefined && !isValidRoutingBase(base)) {
        throw new Error(`[HEDHOP_E1002] ${ROUTING_BASE_MESSAGE}`)
    }
    return config
}
