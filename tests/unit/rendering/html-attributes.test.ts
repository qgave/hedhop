import { describe, expect, it } from 'vitest'
import { normalizeAttributes } from '../../../src/rendering/html-attributes'

const options = { fixPreload: true, stripAttributes: new Set<string>() }

describe('normalizeAttributes preload hints', () => {
    it('does not rewrite preload hints that target scripts or other resources', () => {
        expect(normalizeAttributes('link', ' rel="preload" as="script" href="/x.js"', options)).toBe(
            ' rel="preload" as="script" href="/x.js"'
        )
        expect(normalizeAttributes('link', ' rel="preload" as="font" href="/x.woff2"', options)).toBe(
            ' rel="preload" as="font" href="/x.woff2"'
        )
    })

    it('rewrites stylesheet preload hints with reordered attributes and multi-token rel', () => {
        expect(normalizeAttributes('link', ' rel="preload" as="stylesheet" href="/x.css"', options)).toBe(
            ' rel="preload" as="style" href="/x.css"'
        )
        expect(normalizeAttributes('link', ' as="stylesheet" rel="preload" href="/x.css"', options)).toBe(
            ' as="style" rel="preload" href="/x.css"'
        )
        expect(
            normalizeAttributes('link', ' rel="preload alternate" as="STYLEsheet" href="/x.css"', options)
        ).toBe(' rel="preload alternate" as="style" href="/x.css"')
    })

    it('leaves non-preload and non-link tags untouched', () => {
        expect(normalizeAttributes('link', ' rel="modulepreload" as="stylesheet"', options)).toBe(
            ' rel="modulepreload" as="stylesheet"'
        )
        expect(normalizeAttributes('link', ' rel="stylesheet" as="stylesheet"', options)).toBe(
            ' rel="stylesheet" as="stylesheet"'
        )
        expect(normalizeAttributes('div', ' rel="preload" as="stylesheet"', options)).toBe(
            ' rel="preload" as="stylesheet"'
        )
    })

    it('only fixes preload hints when fixPreload is enabled', () => {
        const noFix = { fixPreload: false, stripAttributes: new Set<string>() }
        expect(normalizeAttributes('link', ' rel="preload" as="stylesheet"', noFix)).toBe(
            ' rel="preload" as="stylesheet"'
        )
    })

    it('rewrites unquoted rel=preload as=stylesheet hints and keeps quoted > intact', () => {
        expect(normalizeAttributes('link', ' rel=preload as=stylesheet title="a>b" href=/x.css', options)).toBe(
            ' rel="preload" as="style" title="a>b" href="/x.css"'
        )
    })
})
