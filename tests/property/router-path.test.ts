import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
    isSafeRedirectTarget,
    normalizeBase,
    normalizeTrailingSlash,
    stripBasePath,
} from '../../src/router/path'
import type { TrailingSlashOption } from '../../src/router/path'
import { RadixTree, ROUTER_LIMITS } from '../../src/router/match/radix'
import { assertProperty } from './helpers'

const segmentArb = fc.stringMatching(/^[a-zA-Z0-9._~-]{1,10}$/)
const baseInputArb: fc.Arbitrary<string | undefined> = fc.oneof(
    fc.constant(undefined),
    fc.string({ maxLength: 12 }),
    fc.constantFrom('/', '', '///', 'app', '/app/', '/a/b//')
)
const normalizedBaseArb = fc
    .array(segmentArb, { maxLength: 3 })
    .map((segments) => normalizeBase(`/${segments.join('/')}`))
const pathArb = fc
    .array(segmentArb, { maxLength: 3 })
    .map((segments) => `/${segments.join('/')}`)
const trailingModeArb: fc.Arbitrary<TrailingSlashOption> = fc.constantFrom(
    false,
    true,
    'remove',
    'add',
    'preserve'
)

const safePathArb = pathArb
const relativePathArb = fc.stringMatching(
    /^[a-zA-Z0-9._~-]{1,8}(\/[a-zA-Z0-9._~-]{1,8}){0,3}$/
)
const absoluteUrlArb = fc
    .tuple(
        fc.constantFrom('http://', 'https://', 'HTTP://', 'HTTPS://', 'Https://'),
        fc.stringMatching(/^[a-z][a-z0-9-]{0,10}\.test$/),
        fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined }),
        fc.array(segmentArb, { maxLength: 3 })
    )
    .map(([scheme, host, port, path]) => {
        const portPart = port === undefined ? '' : `:${port}`
        const pathPart = path.length === 0 ? '' : `/${path.join('/')}`
        return `${scheme}${host}${portPart}${pathPart}`
    })

const mixedCase = (value: string, mask: boolean[]): string =>
    [...value]
        .map((char, index) => (mask[index % mask.length] ? char.toUpperCase() : char))
        .join('')

const dangerousSchemeArb = fc
    .tuple(
        fc.constantFrom('javascript', 'data', 'vbscript', 'mailto', 'file', 'ftp', 'ws', 'custom'),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 11 }),
        fc.constantFrom('alert(1)', 'text/html,<script>', '//example.com', '')
    )
    .map(([scheme, mask, payload]) => `${mixedCase(scheme, mask)}:${payload}`)

const controlCharArb = fc.constantFrom('\u0000', '\u0001', '\u0009', '\u000a', '\u000d', '\u001f', '\u007f')

const decodedParamArb = fc
    .array(
        fc.constantFrom(
            'a', 'Z', '0', ' ', '/', '?', '#', '%', '&', '=', '+', 'é', '你', '🚀', '~', '.', '-', '_'
        ),
        { minLength: 1, maxLength: 12 }
    )
    .map((parts) => parts.join(''))

const routeArb = fc
    .array(segmentArb, { minLength: 1, maxLength: 4 })
    .map((segments) => `/${segments.join('/')}`)

describe('router path helper properties', () => {
    it('normalizeBase returns an idempotent canonical leading-slash prefix', async () => {
        await assertProperty(
            fc.property(baseInputArb, (base) => {
                const normalized = normalizeBase(base)
                expect(normalized.startsWith('/')).toBe(true)
                expect(normalized === '/' || !normalized.endsWith('/')).toBe(true)
                expect(normalizeBase(normalized)).toBe(normalized)
            })
        )
    })

    it('normalizeTrailingSlash is idempotent and canonical for removing modes', async () => {
        await assertProperty(
            fc.property(fc.string({ maxLength: 20 }), trailingModeArb, (path, mode) => {
                const normalized = normalizeTrailingSlash(path, mode)
                expect(normalized.startsWith('/')).toBe(true)
                expect(normalizeTrailingSlash(normalized, mode)).toBe(normalized)
                if (mode === false || mode === 'remove') {
                    expect(normalized === '/' || !normalized.endsWith('/')).toBe(true)
                }
            })
        )
    })

    it('stripBasePath removes a normalized base only on a segment boundary', async () => {
        await assertProperty(
            fc.property(normalizedBaseArb, pathArb, (base, path) => {
                const input = base === '/' ? path : `${base}${path}`
                expect(stripBasePath(input, base)).toBe(path)
            })
        )
    })

    it('stripBasePath leaves base-prefixed non-boundary paths untouched', async () => {
        await assertProperty(
            fc.property(
                fc.array(segmentArb, { minLength: 1, maxLength: 3 }).map((s) => `/${s.join('/')}`),
                segmentArb,
                (base, suffix) => {
                    const input = `${base}${suffix}`
                    expect(stripBasePath(input, base)).toBe(input)
                }
            )
        )
    })

    it('does not treat /application as prefixed by /app', () => {
        expect(stripBasePath('/application', '/app')).toBe('/application')
        expect(stripBasePath('/app/application', '/app')).toBe('/application')
    })

    it('isSafeRedirectTarget accepts generated safe relative paths', async () => {
        await assertProperty(
            fc.property(
                fc.oneof(safePathArb, relativePathArb),
                (target) => {
                    expect(isSafeRedirectTarget(target)).toBe(true)
                }
            )
        )
    })

    it('isSafeRedirectTarget rejects absolute http(s) URLs', async () => {
        await assertProperty(
            fc.property(absoluteUrlArb, (target) => {
                expect(isSafeRedirectTarget(target)).toBe(false)
            })
        )
    })

    it('isSafeRedirectTarget rejects control characters, backslashes and protocol-relative targets', async () => {
        const injectedStringArb = fc.string({ maxLength: 10 })
        await assertProperty(
            fc.property(
                fc.oneof(
                    fc
                        .tuple(injectedStringArb, controlCharArb, injectedStringArb)
                        .map(([before, control, after]) => `${before}${control}${after}`),
                    fc
                        .tuple(injectedStringArb, injectedStringArb)
                        .map(([before, after]) => `${before}\\${after}`),
                    fc.string({ maxLength: 12 }).map((rest) => `//${rest}`)
                ),
                (target) => {
                    expect(isSafeRedirectTarget(target)).toBe(false)
                }
            )
        )
    })

    it('isSafeRedirectTarget rejects dangerous and non-http schemes with arbitrary casing', async () => {
        await assertProperty(
            fc.property(
                fc.oneof(
                    dangerousSchemeArb,
                    fc.constantFrom('javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x')
                ),
                (target) => {
                    expect(isSafeRedirectTarget(target)).toBe(false)
                }
            )
        )
    })

    it('isSafeRedirectTarget rejects non-string values', async () => {
        await assertProperty(
            fc.property(
                fc.oneof(
                    fc.integer(),
                    fc.boolean(),
                    fc.constant(null),
                    fc.constant(undefined),
                    fc.array(fc.integer(), { maxLength: 3 }),
                    fc.constant({ path: '/ok' })
                ),
                (target) => {
                    expect(isSafeRedirectTarget(target)).toBe(false)
                }
            )
        )
    })
})

describe('RadixTree properties', () => {
    it('resolves exactly inserted static routes', async () => {
        await assertProperty(
            fc.property(fc.uniqueArray(routeArb, { minLength: 1, maxLength: 6 }), (routes) => {
                const tree = new RadixTree<string>()
                for (const route of routes) tree.insert(route, `handler:${route}`)

                for (const route of routes) {
                    const match = tree.lookup(route)
                    expect(match?.handler).toBe(`handler:${route}`)
                    expect(match?.params).toEqual({})
                    expect(match?.pattern).toBe(route)
                    expect(tree.lookup(`${route}/`)?.handler).toBe(`handler:${route}`)
                }
            })
        )
    })

    it('prefers static over param over wildcard regardless of insertion order', async () => {
        const orderArb = fc.shuffledSubarray(['static', 'param', 'wildcard'], {
            minLength: 3,
            maxLength: 3,
        })
        await assertProperty(
            fc.property(fc.uniqueArray(segmentArb, { minLength: 3, maxLength: 3 }), orderArb, (parts, order) => {
                const [baseSegment, staticSegment, deepSegment] = parts
                const base = `/${baseSegment}`
                const tree = new RadixTree<string>()
                for (const kind of order) {
                    if (kind === 'static') tree.insert(`${base}/${staticSegment}`, 'static')
                    else if (kind === 'param') tree.insert(`${base}/:id`, 'param')
                    else tree.insert(`${base}/*`, 'wildcard')
                }

                const staticMatch = tree.lookup(`${base}/${staticSegment}`)
                expect(staticMatch?.handler).toBe('static')
                expect(staticMatch?.params).toEqual({})

                const paramMatch = tree.lookup(`${base}/${deepSegment}`)
                expect(paramMatch?.handler).toBe('param')
                expect(paramMatch?.params).toEqual({ id: deepSegment })

                const wildcardMatch = tree.lookup(`${base}/${deepSegment}/${staticSegment}`)
                expect(wildcardMatch?.handler).toBe('wildcard')
                expect(wildcardMatch?.params).toEqual({ '*': `${deepSegment}/${staticSegment}` })
            })
        )
    })

    it('decodes encoded param segments back to the original value', async () => {
        await assertProperty(
            fc.property(decodedParamArb, (value) => {
                const tree = new RadixTree<string>()
                tree.insert('/items/:id', 'item')
                const match = tree.lookup(`/items/${encodeURIComponent(value)}`)
                expect(match?.handler).toBe('item')
                expect(match?.params).toEqual({ id: value })
            })
        )
    })

    it('rejects paths deeper than the configured limit', async () => {
        await assertProperty(
            fc.property(fc.integer({ min: ROUTER_LIMITS.MAX_PATH_DEPTH + 1, max: 45 }), (depth) => {
                const tree = new RadixTree<string>()
                tree.insert('/*', 'wildcard')
                const path = `/${Array.from({ length: depth }, () => 'a').join('/')}`
                expect(tree.lookup(path)).toBeNull()
            })
        )
    })

    it('rejects paths and decoded params longer than the configured limits', async () => {
        await assertProperty(
            fc.property(
                fc.integer({ min: ROUTER_LIMITS.MAX_PATH_LENGTH + 1, max: ROUTER_LIMITS.MAX_PATH_LENGTH + 600 }),
                fc.integer({ min: ROUTER_LIMITS.MAX_PARAM_LENGTH + 1, max: ROUTER_LIMITS.MAX_PARAM_LENGTH + 200 }),
                (pathLength, paramLength) => {
                    const tree = new RadixTree<string>()
                    tree.insert('/u/:id', 'user')
                    expect(tree.lookup(`/${'a'.repeat(pathLength)}`)).toBeNull()
                    expect(tree.lookup(`/u/${'b'.repeat(paramLength)}`)).toBeNull()
                }
            )
        )
    })
})
