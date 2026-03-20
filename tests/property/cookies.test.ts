import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createSessionCookie, readSessionToken } from '../../src/security/session'
import { parseCookies, serializeCookie } from '../../src/shared/utils/cookies'
import { assertProperty } from './helpers'

const safeTokenArb = fc.stringMatching(/^[A-Za-z0-9._~-]{1,40}$/)
const safeNameArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,19}$/)
const safeValueArb = fc.stringMatching(/^[A-Za-z0-9._~-]{0,20}$/)

describe('cookie and session property tests', () => {
    it('round-trips serialized safe cookie name/value pairs through parseCookies', async () => {
        await assertProperty(
            fc.property(safeNameArb, safeValueArb, (name, value) => {
                const parsed = parseCookies(serializeCookie(name, value))
                expect(parsed).toEqual({ [name]: value })
            })
        )
    })

    it('round-trips session tokens through createSessionCookie and readSessionToken', async () => {
        const sameSiteArb: fc.Arbitrary<'Lax' | 'Strict'> = fc.constantFrom('Lax', 'Strict')
        await assertProperty(
            fc.property(
                safeTokenArb,
                fc.boolean(),
                sameSiteArb,
                fc.integer({ min: 0, max: 100_000 }),
                (token, secure, sameSite, maxAge) => {
                    const options = { secure, sameSite, maxAge }
                    const cookie = createSessionCookie(token, options)
                    const header = `${serializeCookie('theme', 'dark')}; ${cookie}`
                    const request = new Request('https://app.test/', { headers: { cookie: header } })
                    expect(readSessionToken(request, options)).toBe(token)
                }
            )
        )
    })

    it('parseCookies preserves pairs, duplicate precedence, "=" in values, and empty values', async () => {
        const cookieValueArb = fc.stringMatching(/^[A-Za-z0-9._~=-]{0,20}$/)
        const entryArb = fc.oneof(
            fc.tuple(safeNameArb, cookieValueArb).map(([name, value]) => ({
                kind: 'pair' as const,
                name,
                value,
            })),
            safeNameArb.map((name) => ({ kind: 'flag' as const, name })),
            fc.constant({ kind: 'empty' as const })
        )
        const wsArb = fc.constantFrom('', ' ', '  ')

        await assertProperty(
            fc.property(
                fc.array(entryArb, { maxLength: 12 }),
                wsArb,
                wsArb,
                (entries, padLeft, padRight) => {
                    const expected: Record<string, string> = {}
                    const chunks = entries.map((entry) => {
                        if (entry.kind === 'empty') return `${padLeft}${padRight}`
                        if (entry.kind === 'flag') {
                            expected[entry.name] = ''
                            return `${padLeft}${entry.name}${padRight}`
                        }
                        expected[entry.name] = entry.value.trim()
                        return `${padLeft}${entry.name}${padRight}=${padLeft}${entry.value}${padRight}`
                    })
                    const header = chunks.join(';')
                    expect(parseCookies(header)).toEqual(expected)
                }
            )
        )
    })

    it('parseCookies never throws on arbitrary headers and returns normalized keys with string values', async () => {
        await assertProperty(
            fc.property(fc.option(fc.string({ maxLength: 100 }), { nil: null }), (header) => {
                expect(() => parseCookies(header)).not.toThrow()
                const parsed = parseCookies(header)
                expect(parsed).not.toBeNull()
                expect(typeof parsed).toBe('object')
                for (const [key, value] of Object.entries(parsed)) {
                    expect(key.length).toBeGreaterThan(0)
                    expect(key).toBe(key.trim())
                    expect(key).not.toContain(';')
                    expect(key).not.toContain('=')
                    expect(typeof value).toBe('string')
                    expect(value).toBe(value.trim())
                }
            })
        )
    })
})
