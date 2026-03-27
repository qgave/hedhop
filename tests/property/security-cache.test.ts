import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { escapeHtml, sanitizeFilename, sanitizeUrl } from '../../src/security/sanitize'
import { stableStringify } from '../../src/data/stable-stringify'
import { MemoryCache } from '../../src/data/cache'
import { assertProperty } from './helpers'

const entityMap: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    '#039': "'",
}

const decodeEscapedHtml = (value: string): string =>
    value.replace(/&(amp|lt|gt|quot|#039);/g, (_, entity: string) => entityMap[entity])

const mixedCase = (value: string, mask: boolean[]): string =>
    [...value]
        .map((char, index) => (mask[index % mask.length] ? char.toUpperCase() : char))
        .join('')

const dangerousProtocolCaseArb = fc
    .tuple(
        fc.constantFrom('javascript:', 'data:', 'vbscript:'),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }),
        fc.array(fc.constantFrom(' ', '\t', '\n', '\r', '\f', '\v'), { maxLength: 3 }),
        fc.array(fc.constantFrom(' ', '\t', '\n', '\r', '\f', '\v'), { maxLength: 3 }),
        fc.constantFrom('alert(1)', 'text/html,<svg>', '')
    )
    .map(([protocol, mask, leading, trailing, payload]) =>
        `${leading.join('')}${mixedCase(protocol, mask)}${payload}${trailing.join('')}`
    )

const safeUrlArb = fc
    .tuple(
        fc.constantFrom('https://', 'http://', '/', './', 'mailto:user@', 'ftp://'),
        fc.stringMatching(/^[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]{0,20}$/)
    )
    .map(([prefix, rest]) => `${prefix}${rest}`)

const cacheKeys = ['alpha', 'beta', 'gamma', 'delta']
const cacheTags = ['tag-a', 'tag-b', 'tag-c']

type CacheValue = number | string
interface ModelEntry {
    value: CacheValue
    tags: Set<string>
}

type CacheOp =
    | { kind: 'set'; key: string; value: CacheValue; tags: string[] }
    | { kind: 'get'; key: string }
    | { kind: 'delete'; key: string }
    | { kind: 'invalidate'; tag: string }
    | { kind: 'clear' }

const keyArb = fc.constantFrom(...cacheKeys)
const tagArb = fc.constantFrom(...cacheTags)
const valueArb: fc.Arbitrary<CacheValue> = fc.oneof(
    fc.integer({ min: 0, max: 1000 }),
    fc.stringMatching(/^[a-z]{1,6}$/)
)
const setOpArb: fc.Arbitrary<CacheOp> = fc
    .tuple(keyArb, valueArb, fc.array(tagArb, { maxLength: 3 }))
    .map(([key, value, tags]) => ({ kind: 'set', key, value, tags }))
const getOpArb: fc.Arbitrary<CacheOp> = keyArb.map((key) => ({ kind: 'get', key }))
const deleteOpArb: fc.Arbitrary<CacheOp> = keyArb.map((key) => ({ kind: 'delete', key }))
const invalidateOpArb: fc.Arbitrary<CacheOp> = tagArb.map((tag) => ({ kind: 'invalidate', tag }))
const clearOpArb: fc.Arbitrary<CacheOp> = fc.constant({ kind: 'clear' })
const opArb: fc.Arbitrary<CacheOp> = fc.oneof(
    setOpArb,
    getOpArb,
    deleteOpArb,
    invalidateOpArb,
    clearOpArb
)

const modelSet = (
    model: Map<string, ModelEntry>,
    maxItems: number,
    key: string,
    value: CacheValue,
    tags: string[]
): void => {
    model.delete(key)
    if (model.size >= maxItems) {
        const oldest = model.keys().next().value
        if (oldest !== undefined) model.delete(oldest)
    }
    model.set(key, { value, tags: new Set(tags) })
}

const modelInvalidate = (model: Map<string, ModelEntry>, tag: string): number => {
    let count = 0
    for (const key of [...model.keys()]) {
        if (model.get(key)?.tags.has(tag)) {
            model.delete(key)
            count++
        }
    }
    return count
}

const applyOp = (
    cache: MemoryCache,
    model: Map<string, ModelEntry>,
    maxItems: number,
    op: CacheOp
): void => {
    if (op.kind === 'set') {
        cache.set(op.key, op.value, { tags: op.tags })
        modelSet(model, maxItems, op.key, op.value, op.tags)
        expect(cache.get(op.key)).toBe(op.value)
        return
    }
    if (op.kind === 'get') {
        expect(cache.get(op.key)).toBe(model.get(op.key)?.value)
        return
    }
    if (op.kind === 'delete') {
        const existed = model.delete(op.key)
        expect(cache.delete(op.key)).toBe(existed)
        return
    }
    if (op.kind === 'invalidate') {
        expect(cache.invalidateTag(op.tag)).toBe(modelInvalidate(model, op.tag))
        return
    }
    cache.clear()
    model.clear()
}

const nestValue = (depth: number, leaf: unknown): unknown => {
    let value = leaf
    for (let index = 0; index < depth; index++) {
        value = index % 2 === 0 ? { next: value } : [value]
    }
    return value
}

describe('sanitization properties', () => {
    it('escapeHtml escapes every dangerous character and round-trips through entity decoding', async () => {
        await assertProperty(
            fc.property(fc.string({ maxLength: 50 }), (input) => {
                const escaped = escapeHtml(input)
                expect(escaped).not.toMatch(/[<>"']/)
                expect(escaped.replace(/&(?:amp|lt|gt|quot|#039);/g, '')).not.toContain('&')
                expect(escaped.length).toBeGreaterThanOrEqual(input.length)
                expect(decodeEscapedHtml(escaped)).toBe(input)
            })
        )
    })

    it('sanitizeFilename keeps an allowed charset, bounded length and is idempotent', async () => {
        await assertProperty(
            fc.property(fc.string({ maxLength: 300 }), (input) => {
                const sanitized = sanitizeFilename(input)
                expect(sanitized).toMatch(/^[a-zA-Z0-9._-]*$/)
                expect(sanitized.length).toBeLessThanOrEqual(255)
                expect(sanitizeFilename(sanitized)).toBe(sanitized)
            })
        )
    })

    it('sanitizeUrl neutralizes dangerous protocols with mixed case and surrounding whitespace', async () => {
        await assertProperty(
            fc.property(dangerousProtocolCaseArb, (url) => {
                expect(sanitizeUrl(url)).toBe('about:blank')
            })
        )
    })

    it('sanitizeUrl leaves safe URLs unchanged and is idempotent', async () => {
        await assertProperty(
            fc.property(fc.oneof(safeUrlArb, fc.string({ maxLength: 60 })), (url) => {
                const sanitized = sanitizeUrl(url)
                expect(sanitizeUrl(sanitized)).toBe(sanitized)
            })
        )
        await assertProperty(
            fc.property(safeUrlArb, (url) => {
                expect(sanitizeUrl(url)).toBe(url)
            })
        )
    })
})

describe('stableStringify properties', () => {
    it('is independent of object key order and round-trips JSON-safe values', async () => {
        const keyArb = fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9_-]{0,7}$/)
        const jsonObjectArb = fc.dictionary(keyArb, fc.jsonValue(), { maxKeys: 5 })
        await assertProperty(
            fc.property(jsonObjectArb, (value) => {
                const reversed = Object.fromEntries(
                    Object.keys(value)
                        .reverse()
                        .map((key) => [key, value[key]])
                )
                const serialized = stableStringify(value)
                expect(stableStringify(reversed)).toBe(serialized)
                expect(stableStringify(JSON.parse(serialized))).toBe(serialized)
                expect(JSON.parse(serialized)).toEqual(JSON.parse(JSON.stringify(value)))
            })
        )
    })

    it('terminates on deeply nested structures with the max-depth marker', async () => {
        await assertProperty(
            fc.property(fc.integer({ min: 0, max: 30 }), (depth) => {
                const serialized = stableStringify(nestValue(depth, 'leaf'))
                expect(typeof serialized).toBe('string')
                if (depth >= 11) expect(serialized).toContain('MaxDepth')
            })
        )
    })

    it('terminates on cyclic object graphs', () => {
        const node: Record<string, unknown> = { name: 'root' }
        node.self = node
        const serialized = stableStringify(node)
        expect(typeof serialized).toBe('string')
        expect(serialized).toContain('MaxDepth')
    })
})

describe('MemoryCache model properties', () => {
    it('matches a reference model for set/get/delete/invalidateTag/clear with eviction', async () => {
        await assertProperty(
            fc.property(
                fc.integer({ min: 1, max: 5 }),
                fc.array(opArb, { maxLength: 24 }),
                (maxItems, ops) => {
                    const cache = new MemoryCache(maxItems)
                    const model = new Map<string, ModelEntry>()
                    for (const op of ops) applyOp(cache, model, maxItems, op)
                    for (const key of cacheKeys) {
                        expect(cache.get(key)).toBe(model.get(key)?.value)
                    }
                }
            )
        )
    })
})
