import { describe, expect, it } from 'vitest'
import { stableStringify } from '../../../src/data/stable-stringify'

describe('stableStringify', () => {
    it('sorts object keys deterministically', () => {
        expect(stableStringify({ b: 1, a: { d: 2, c: 3 } }))
            .toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }))
    })

    it('serializes Headers and URLSearchParams entries', () => {
        const first = new Headers({ 'X-B': '2', 'X-A': '1' })
        const second = new Headers({ 'x-a': '1', 'x-b': '2' })
        expect(stableStringify(first)).toBe(stableStringify(second))
        expect(stableStringify(new Headers({ 'X-A': '1' })))
            .not.toBe(stableStringify(new Headers({ 'X-A': '2' })))

        expect(stableStringify(new URLSearchParams('a=1&b=2')))
            .not.toBe(stableStringify(new URLSearchParams('a=1&b=3')))
    })

    it('handles non-finite numbers, undefined, dates, and sets', () => {
        expect(stableStringify({ value: undefined })).toBe('{"value":undefined}')
        expect(stableStringify(Number.NaN)).toBe('Number:NaN')
        expect(stableStringify(new Date('2024-01-01T00:00:00.000Z')))
            .toBe('Date:"2024-01-01T00:00:00.000Z"')
        expect(stableStringify(new Set([1, 2]))).toBe(stableStringify(new Set([1, 2])))
    })

    it('serializes primitives and special values deterministically', () => {
        expect(stableStringify(null)).toBe('null')
        expect(stableStringify(undefined)).toBe('undefined')
        expect(stableStringify(true)).toBe('true')
        expect(stableStringify(Number.POSITIVE_INFINITY)).toBe('Number:Infinity')
        expect(stableStringify(Number.NEGATIVE_INFINITY)).toBe('Number:-Infinity')
        expect(stableStringify(-0)).toBe('0')
        expect(stableStringify(BigInt(12))).toBe('BigInt:12')
        const fn = (): number => 1
        expect(stableStringify(fn)).toMatch(/^Function#\d+$/)
        expect(stableStringify(fn)).toBe(stableStringify(fn))
        const localSymbol = Symbol('x')
        expect(stableStringify(localSymbol)).toMatch(/^Symbol#\d+$/)
        expect(stableStringify(localSymbol)).toBe(stableStringify(localSymbol))
        expect(stableStringify(Symbol.for('x'))).toBe('SymbolKey:"x"')
        expect(stableStringify({ b: 1, a: [3, 1, 2] })).toBe('{"a":[3,1,2],"b":1}')
    })

    it('does not collide between distinct runtime types and lookalike strings', () => {
        const date = new Date('2024-01-01T00:00:00.000Z')
        expect(stableStringify(date)).not.toBe(stableStringify(date.toISOString()))
        expect(stableStringify(BigInt(12))).not.toBe(stableStringify('12n'))
        expect(stableStringify(BigInt(12))).not.toBe(stableStringify('BigInt:12'))
        expect(stableStringify(Number.NaN)).not.toBe(stableStringify('NaN'))
        expect(stableStringify(Number.POSITIVE_INFINITY)).not.toBe(stableStringify('Infinity'))
        expect(stableStringify(Number.NEGATIVE_INFINITY)).not.toBe(stableStringify('-Infinity'))
        expect(stableStringify(() => 1)).not.toBe(stableStringify('[function]'))
        expect(stableStringify(Symbol('x'))).not.toBe(stableStringify('[symbol]'))
        expect(stableStringify(Symbol('x'))).not.toBe(stableStringify('Symbol:"x"'))
        expect(stableStringify(() => 1)).not.toBe(stableStringify(() => 1))
        expect(stableStringify(Symbol('x'))).not.toBe(stableStringify(Symbol('x')))
        expect(stableStringify(undefined)).not.toBe(stableStringify('undefined'))
        expect(stableStringify(new Date('invalid'))).toBe('Date:Invalid')
    })

    it('distinguishes the depth marker from the literal string', () => {
        expect(stableStringify('[max depth]')).toBe('"[max depth]"')
        expect(stableStringify('leaf', 11)).not.toBe(stableStringify('[max depth]'))
    })

    it('serializes headers, params, forms, maps, and sets with exact prefixes', () => {
        expect(stableStringify(new Headers({ 'X-B': '2', 'X-A': '1' })))
            .toBe('Headers:[["x-a","1"],["x-b","2"]]')
        expect(stableStringify(new URLSearchParams('b=2&a=1')))
            .toBe('URLSearchParams:[["b","2"],["a","1"]]')

        const form = new FormData()
        form.append('a', '1')
        form.append('file', new File(['hello'], 'note.txt', { type: 'text/plain' }))
        expect(stableStringify(form)).toBe(
            'FormData:[["a","1"],["file",{"name":"note.txt","size":5,"type":"text/plain"}]]'
        )
        expect(stableStringify(new Map([['b', 2], ['a', 1]])))
            .toBe('Map:[["b",2],["a",1]]')
        expect(stableStringify(new Set([1, 2]))).toBe('Set:[1,2]')
    })

    it('truncates values deeper than the maximum depth', () => {
        expect(stableStringify('leaf', 10)).toBe('"leaf"')
        expect(stableStringify('leaf', 11)).toBe('MaxDepth')

        let value: unknown = 'leaf'
        for (let i = 0; i < 11; i++) value = { next: value }
        expect(stableStringify(value)).toContain('MaxDepth')

        // Documented limit: values that only differ below MAX_DEPTH share a key.
        const first: Record<string, unknown> = { leaf: 'one' }
        const second: Record<string, unknown> = { leaf: 'two' }
        let deepFirst: Record<string, unknown> = first
        let deepSecond: Record<string, unknown> = second
        for (let i = 0; i < 11; i++) {
            deepFirst = { next: deepFirst }
            deepSecond = { next: deepSecond }
        }
        expect(stableStringify(deepFirst)).toBe(stableStringify(deepSecond))
    })

    it('uses object identity when reading keys throws', () => {
        const makeThrowing = () => ({
            get a(): number {
                throw new Error('nope')
            },
        })
        const first = makeThrowing()
        const second = makeThrowing()
        expect(stableStringify(first)).toMatch(/^OpaqueObject#\d+$/)
        expect(stableStringify(first)).toBe(stableStringify(first))
        expect(stableStringify(first)).not.toBe(stableStringify(second))
        expect(stableStringify(first)).not.toBe(stableStringify('[object Object]'))
    })
})
