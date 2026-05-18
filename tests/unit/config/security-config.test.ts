import { describe, expect, it } from 'vitest'
import { defaults, parseConfig, HedhopConfigError } from '../../../src/config/schema'

const captureConfigError = (config: unknown): HedhopConfigError => {
    try {
        parseConfig(config)
    } catch (error) {
        if (error instanceof HedhopConfigError) return error
        throw error
    }
    throw new Error('expected parseConfig to throw')
}

describe('security and server hardening config', () => {
    it('provides safe defaults', () => {
        const prod = defaults({ mode: 'production', command: 'build' })
        expect(prod.server.trustProxy).toBe(false)
        expect(prod.server.maxBodySize).toBe(1024 * 1024)
        expect(prod.security.allowedOrigins).toEqual([])
        expect(prod.security.trustSameSite).toBe(false)
        expect(prod.security.exemptPaths).toEqual([])
    })

    it('accepts explicit origin, same-site, exempt path, proxy and body limit options', () => {
        const config = parseConfig({
            server: { trustProxy: true, maxBodySize: 2048 },
            security: {
                allowedOrigins: ['https://app.example.com', 'http://localhost:3000/'],
                trustSameSite: true,
                exemptPaths: ['/api/webhook', '/api/hooks/*'],
            },
        })
        expect(config.server.trustProxy).toBe(true)
        expect(config.server.maxBodySize).toBe(2048)
        expect(config.security.allowedOrigins).toEqual([
            'https://app.example.com',
            'http://localhost:3000/',
        ])
        expect(config.security.trustSameSite).toBe(true)
        expect(config.security.exemptPaths).toEqual(['/api/webhook', '/api/hooks/*'])
    })

    it('rejects malformed allowedOrigins entries', () => {
        const invalid = [
            'app.example.com',
            'ftp://app.example.com',
            'https://app.example.com/path',
            'https://app.example.com?x=1',
            'https://app.example.com#hash',
            'https://user:pass@app.example.com',
            'not a url',
        ]
        for (const origin of invalid) {
            const error = captureConfigError({ security: { allowedOrigins: [origin] } })
            expect(error.code, origin).toBe('HEDHOP_E1001')
            expect(error.message, origin).toContain('allowedOrigins')
        }
    })

    it('rejects malformed exemptPaths entries', () => {
        const invalid = [
            'api/webhook',
            '//evil.example/webhook',
            '/api?x=1',
            '/api#hash',
            '/api webhook',
            '/api\\webhook',
            '/api/../admin',
            '/api/./admin',
        ]
        for (const pattern of invalid) {
            const error = captureConfigError({ security: { exemptPaths: [pattern] } })
            expect(error.code, pattern).toBe('HEDHOP_E1001')
            expect(error.message, pattern).toContain('exemptPaths')
        }
    })

    it('validates trustProxy and maxBodySize bounds', () => {
        expect(() => parseConfig({ server: { trustProxy: 'yes' } })).toThrow(HedhopConfigError)
        for (const maxBodySize of [0, -1, 1.5, 1024 * 1024 * 1024 + 1]) {
            const error = captureConfigError({ server: { maxBodySize } })
            expect(error.message, String(maxBodySize)).toContain('server.maxBodySize')
        }
    })
})
