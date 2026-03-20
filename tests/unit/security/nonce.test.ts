import { describe, expect, it } from 'vitest'
import { generateNonce, getNonce, runWithNonce } from '../../../src/security/nonce'

describe('CSP nonce', () => {
    it('generates a 128-bit hex nonce', () => {
        const nonce = generateNonce()
        expect(nonce).toMatch(/^[0-9a-f]{32}$/)
        expect(nonce).toHaveLength(32)
    })

    it('generates unique values', () => {
        const nonces = new Set(Array.from({ length: 100 }, () => generateNonce()))
        expect(nonces.size).toBe(100)
    })

    it('stores the nonce in async-local context', () => {
        expect(getNonce()).toBeUndefined()
        expect(runWithNonce('abc', () => getNonce())).toBe('abc')
        expect(getNonce()).toBeUndefined()
    })
})
