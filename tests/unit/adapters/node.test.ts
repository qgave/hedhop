import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    acceptedEncoding,
    parseRange,
    safeStaticPath,
} from '../../../src/integrations/adapters/node'

const root = path.resolve('/tmp/hedhop-static')

describe('Node adapter helpers', () => {
    it('rejects traversal and dotfiles', () => {
        expect(safeStaticPath(root, '/../etc/passwd')).toBeNull()
        expect(safeStaticPath(root, '/%2e%2e/etc/passwd')).toBeNull()
        expect(safeStaticPath(root, '/.env')).toBeNull()
        expect(safeStaticPath(root, '/.well-known/security.txt')).toContain('.well-known')
        expect(safeStaticPath(root, '/assets/app.js')).toBe(path.join(root, 'assets/app.js'))
    })

    it('parses byte ranges', () => {
        expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
        expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
        expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
        expect(parseRange('bytes=100-', 100)).toBeNull()
        expect(parseRange('bytes=-0', 100)).toBeNull()
        expect(parseRange('bytes=-10', 0)).toBeNull()
        expect(parseRange('bytes=0-0', 0)).toBeNull()
        expect(parseRange('items=0-1', 100)).toBeNull()
    })

    it('respects Accept-Encoding quality values', () => {
        const make = (value: string) => ({ headers: { 'accept-encoding': value } }) as never
        expect(acceptedEncoding(make('gzip'))).toBe('gzip')
        expect(acceptedEncoding(make('br;q=0.5, gzip;q=1'))).toBe('gzip')
        expect(acceptedEncoding(make('br;q=1, gzip;q=1'))).toBe('br')
        expect(acceptedEncoding(make('identity'))).toBeNull()
    })
})
