import type { Plugin } from 'vite'
import { init, parse } from 'es-module-lexer'
import { createFilter } from '@rollup/pluginutils'

const CORE_MODULES = new Set([
    'fs', 'path', 'crypto', 'http', 'https', 'net', 'tls', 'child_process',
    'cluster', 'os', 'worker_threads', 'stream', 'readline', 'dgram', 'dns', 'vm'
])

const SERVER_PACKAGES = new Set([
    'pg', 'mysql', 'mysql2', 'mongodb', 'redis', 'ioredis', 'argon2', 'bcrypt',
    'bcryptjs', 'jsonwebtoken', 'nodemailer', 'express', 'fastify', 'koa'
])

const cache = new Map<number, string[]>()

const hash = (str: string): number => {
    let h = 5381
    for (let i = 0; i < str.length; i++) h = (h * 33) ^ str.charCodeAt(i)
    return h >>> 0
}

export interface BoundaryValidatorOptions {
    enabled?: boolean
    strict?: boolean
    additionalServerModules?: string[]
    include?: string | RegExp | (string | RegExp)[]
    exclude?: string | RegExp | (string | RegExp)[]
}

const getViolations = (code: string, customModules: Set<string>): string[] => {
    const key = hash(code)
    if (cache.has(key)) return cache.get(key)!

    const [imports] = parse(code)
    const violations: string[] = []

    for (const { n: name } of imports) {
        if (!name) continue

        if (CORE_MODULES.has(name) || (name.startsWith('node:') && CORE_MODULES.has(name.slice(5)))) {
            violations.push(name)
            continue
        }

        const pkg = name.split('/')[0]
        if (SERVER_PACKAGES.has(pkg) || customModules.has(pkg)) {
            violations.push(name)
        }
    }

    cache.set(key, violations)
    return violations
}

export function boundaryValidator(options: BoundaryValidatorOptions = {}): Plugin {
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
            await init
        },

        transform(code, id) {
            if (!enabled || !filter(id)) return null
            if (!code.includes('use client')) return null // Fast check before regex
            if (!/^['"]use client['"]/m.test(code)) return null

            try {
                const violations = getViolations(code, customModules)

                if (violations.length > 0) {
                    const msg = `[Hedhop] Server-only module(s) detected in client component:\n  File: ${id}\n  Modules: ${violations.join(', ')}`
                    strict ? this.error(msg) : this.warn(msg)
                }
            } catch { }

            return null
        }
    }
}
