import { transformWithOxc, type Plugin } from 'vite'
import { init, parse } from 'es-module-lexer/minimal'
import { createFilter } from '@rollup/pluginutils'
import { hasUseClientDirective } from '../../shared/utils/client-directive.ts'

const CORE_MODULES = new Set([
    'fs', 'path', 'crypto', 'http', 'https', 'net', 'tls', 'child_process',
    'cluster', 'os', 'worker_threads', 'stream', 'readline', 'dgram', 'dns', 'vm'
])

const isCoreModule = (name: string): boolean => {
    const normalized = name.startsWith('node:') ? name.slice(5) : name
    return CORE_MODULES.has(normalized) || CORE_MODULES.has(normalized.split('/')[0])
}

const SERVER_PACKAGES = new Set([
    'pg', 'mysql', 'mysql2', 'mongodb', 'redis', 'ioredis', 'argon2', 'bcrypt',
    'bcryptjs', 'jsonwebtoken', 'nodemailer', 'express', 'fastify', 'koa'
])

export interface BoundaryValidatorOptions {
    enabled?: boolean
    strict?: boolean
    additionalServerModules?: string[]
    include?: string | RegExp | (string | RegExp)[]
    exclude?: string | RegExp | (string | RegExp)[]
}

const isCustomServerModule = (name: string, customModules: Set<string>): boolean => {
    if (customModules.has(name)) return true
    for (const customModule of customModules) {
        if (name.startsWith(customModule + '/')) return true
    }
    return false
}

/** @internal */
export const getViolations = (code: string, customModules: Set<string>): string[] => {
    const [imports] = parse(code)
    const violations: string[] = []

    for (const { n: name } of imports) {
        if (!name) continue

        if (isCoreModule(name)) {
            violations.push(name)
            continue
        }

        const pkg = name.startsWith('@')
            ? name.split('/').slice(0, 2).join('/')
            : name.split('/')[0]
        if (
            SERVER_PACKAGES.has(pkg) ||
            customModules.has(pkg) ||
            isCustomServerModule(name, customModules)
        ) {
            violations.push(name)
        }
    }

    return violations
}

export const boundaryValidator = (options: BoundaryValidatorOptions = {}): Plugin => {
    const {
        enabled = true,
        strict = false,
        additionalServerModules = [],
        include = ['**/*.tsx', '**/*.jsx', '**/*.ts', '**/*.js'],
        exclude = ['**/node_modules/**']
    } = options

    const filter = createFilter(include, exclude)
    const customModules = new Set(additionalServerModules)

    return {
        name: 'hedhop:boundary-validator',
        enforce: 'pre',

        async buildStart() {
            await init()
        },

        async transform(code, id) {
            if (!enabled || !filter(id)) return null
            if (!code.includes('use client')) return null // Fast check before parsing
            if (!hasUseClientDirective(code)) return null

            let violations: string[]
            try {
                // raw .tsx/.ts has types/JSX es-module-lexer can't parse; strip with Oxc first
                const transformed = await transformWithOxc(code, id, {
                    typescript: { onlyRemoveTypeImports: true },
                })
                violations = getViolations(transformed.code, customModules)
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error)
                const msg = `[Hedhop] Boundary validator could not parse client component:\n  File: ${id}\n  Reason: ${detail}`
                if (strict) this.error(msg)
                else this.warn(msg)
                return null
            }

            if (violations.length > 0) {
                const msg = `[Hedhop] Server-only module(s) detected in client component:\n  File: ${id}\n  Modules: ${violations.join(', ')}`
                if (strict) this.error(msg)
                else this.warn(msg)
            }

            return null
        }
    }
}
