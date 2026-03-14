import { describe, expect, it } from 'vitest'
import { scanNextHtmlToken } from '../../../src/rendering/html-tokenizer'

describe('scanNextHtmlToken truncated inputs', () => {
    it('requests more input for incomplete markup tokens', () => {
        for (const input of ['<', '</div', '<!DOCTYPE', '<!-- abc', '<script']) {
            expect(scanNextHtmlToken(input, null, false)).toBeNull()
        }
    })

    it('flushes incomplete markup tokens verbatim at EOF', () => {
        expect(scanNextHtmlToken('<', null, true)).toEqual({
            token: { kind: 'text', value: '<' },
            rest: '',
            nextRawTag: null,
        })
        expect(scanNextHtmlToken('</div', null, true)).toEqual({
            token: { kind: 'end-tag', value: '</div' },
            rest: '',
            nextRawTag: null,
        })
        expect(scanNextHtmlToken('<!DOCTYPE', null, true)).toEqual({
            token: { kind: 'declaration', value: '<!DOCTYPE' },
            rest: '',
            nextRawTag: null,
        })
        expect(scanNextHtmlToken('<!-- abc', null, true)).toEqual({
            token: { kind: 'comment', value: '<!-- abc' },
            rest: '',
            nextRawTag: null,
        })
        expect(scanNextHtmlToken('<script', null, true)).toEqual({
            token: { kind: 'text', value: '<script' },
            rest: '',
            nextRawTag: null,
        })
    })

    it('flushes incomplete raw text verbatim at EOF', () => {
        expect(scanNextHtmlToken('abc', 'script', false)).toBeNull()
        expect(scanNextHtmlToken('abc', 'script', true)).toEqual({
            token: { kind: 'raw', value: 'abc' },
            rest: '',
            nextRawTag: null,
        })
        expect(scanNextHtmlToken('const x = "<', 'script', true)).toEqual({
            token: { kind: 'raw', value: 'const x = "<' },
            rest: '',
            nextRawTag: null,
        })
    })

    it('holds a partial raw closing tag until EOF', () => {
        expect(scanNextHtmlToken('x</scr', 'script', false)).toBeNull()
        expect(scanNextHtmlToken('x</scr', 'script', true)).toEqual({
            token: { kind: 'raw', value: 'x</scr' },
            rest: '',
            nextRawTag: null,
        })
    })
})
