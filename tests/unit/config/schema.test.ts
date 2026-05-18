import { describe, expect, it } from 'vitest'
import { defaults, defineConfig, parseConfig, HedhopConfigError } from '../../../src/config/schema'

const captureConfigError = (config: unknown): HedhopConfigError => {
    try {
        parseConfig(config)
    } catch (error) {
        if (error instanceof HedhopConfigError) return error
        throw error
    }
    throw new Error('expected parseConfig to throw')
}

describe('config schema', () => {
    it('resolves development and production defaults', () => {
        const dev = defaults({ mode: 'development', command: 'serve' })
        const prod = defaults({ mode: 'production', command: 'build' })

        expect(dev.debug).toBe(true)
        expect(dev.hmr).toBe(true)
        expect(dev.server.warmup).toBe(true)
        expect(prod.debug).toBe(false)
        expect(prod.routing.base).toBe('/')
        expect(prod.server.port).toBe(7105)
        expect(prod.server.host).toBe('127.0.0.1')
        expect(prod.server.ssrTimeout).toBe(15000)
        expect(prod.security.csp).toBe('report-only')
        expect(prod.server.warmup).toBe(false)
    })

    it('does not enable debug or hmr for build commands with non-production modes', () => {
        const staging = defaults({ mode: 'staging', command: 'build' })
        expect(staging.debug).toBe(false)
        expect(staging.hmr).toBe(false)
    })

    it('merges nested defaults', () => {
        const config = parseConfig({ routing: { trailingSlash: 'add' }, server: { port: 9000 } })
        expect(config.routing.base).toBe('/')
        expect(config.routing.trailingSlash).toBe('add')
        expect(config.server.port).toBe(9000)
        expect(config.server.host).toBe('127.0.0.1')
    })

    it('allows turning CSP off explicitly', () => {
        const config = parseConfig({ security: { csp: 'off' } })
        expect(config.security.csp).toBe('off')
    })

    it('allows opting into network access with server.host', () => {
        const config = parseConfig({ server: { host: '0.0.0.0' } })
        expect(config.server.host).toBe('0.0.0.0')
    })

    it('fails with a coded error for unknown keys', () => {
        try {
            parseConfig({ unknownKey: true })
            throw new Error('expected parseConfig to throw')
        } catch (error) {
            expect(error).toBeInstanceOf(HedhopConfigError)
            expect((error as HedhopConfigError).code).toBe('HEDHOP_E1001')
            expect((error as HedhopConfigError).message).toContain('unknownKey')
        }
    })

    it('validates routing.base', () => {
        expect(() => parseConfig({ routing: { base: 'relative' } })).toThrow(HedhopConfigError)
        expect(defineConfig({ routing: { base: '/' } })).toEqual({ routing: { base: '/' } })
        expect(() => defineConfig({ routing: { base: 'relative' } })).toThrow(/routing.base/)
    })

    it('rejects non-normalized or unsafe routing.base values consistently', () => {
        const invalid = [
            'relative',
            '//evil.com',
            '/app//x',
            '/app?x=1',
            '/app#hash',
            '/app ',
            '/a\tb',
            '/a\u0000b',
            '/./app',
            '/app/../x',
            '/app/..',
            '/app/.',
            '/a\\b',
            '//',
        ]
        for (const base of invalid) {
            expect(() => parseConfig({ routing: { base } }), base).toThrow(HedhopConfigError)
            expect(() => defineConfig({ routing: { base } }), base).toThrow(/routing\.base/)
        }

        const valid = ['/', '/app', '/app/sub', '/app/']
        for (const base of valid) {
            expect(parseConfig({ routing: { base } }).routing.base, base).toBe(base)
            expect(defineConfig({ routing: { base } }), base).toEqual({ routing: { base } })
        }
    })

    it('validates server.port bounds and integer values', () => {
        for (const port of [0, 65536, 1.5]) {
            const error = captureConfigError({ server: { port } })
            expect(error.code).toBe('HEDHOP_E1001')
            expect(error.message).toContain('server.port')
        }
        for (const port of [1, 65535]) {
            expect(parseConfig({ server: { port } }).server.port).toBe(port)
        }
    })

    it('validates server.ssrTimeout bounds', () => {
        for (const ssrTimeout of [999, 120001]) {
            const error = captureConfigError({ server: { ssrTimeout } })
            expect(error.code).toBe('HEDHOP_E1001')
            expect(error.message).toContain('server.ssrTimeout')
        }
        for (const ssrTimeout of [1000, 120000]) {
            expect(parseConfig({ server: { ssrTimeout } }).server.ssrTimeout).toBe(ssrTimeout)
        }
    })

    it('validates server.warmup shapes', () => {
        for (const warmup of ['true', 'src/components', ['relative'], ['src/components'], [true]]) {
            const error = captureConfigError({ server: { warmup } })
            expect(error.code).toBe('HEDHOP_E1001')
            expect(error.message).toContain('server.warmup')
        }
        expect(parseConfig({ server: { warmup: true } }).server.warmup).toBe(true)
        expect(parseConfig({ server: { warmup: false } }).server.warmup).toBe(false)
        expect(parseConfig({ server: { warmup: ['/src/components'] } }).server.warmup)
            .toEqual(['/src/components'])
    })

    it('validates routing.trailingSlash', () => {
        for (const trailingSlash of ['always', 'invalid', 1, null]) {
            const error = captureConfigError({ routing: { trailingSlash } })
            expect(error.code).toBe('HEDHOP_E1001')
            expect(error.message).toContain('routing.trailingSlash')
        }
        for (const trailingSlash of [false, true, 'remove', 'add', 'preserve']) {
            expect(parseConfig({ routing: { trailingSlash } }).routing.trailingSlash)
                .toBe(trailingSlash)
        }
    })

    it('produces HedhopConfigError E1001 for strict nested server and routing keys', () => {
        const cases = [
            { config: { server: { unknownServerKey: true } }, key: 'unknownServerKey' },
            { config: { routing: { unknownRoutingKey: true } }, key: 'unknownRoutingKey' },
        ]
        for (const { config, key } of cases) {
            const error = captureConfigError(config)
            expect(error).toBeInstanceOf(HedhopConfigError)
            expect(error.name).toBe('HedhopConfigError')
            expect(error.code).toBe('HEDHOP_E1001')
            expect(error.message).toContain('HEDHOP_E1001')
            expect(error.message).toContain(key)
            expect(error.issues.length).toBeGreaterThan(0)
        }
    })
})
