import { describe, expect, it } from 'vitest'
import { RadixTree, ROUTER_LIMITS } from '../../../src/router/match/radix'

describe('RadixTree', () => {
    it('prefers static segments over params', () => {
        const tree = new RadixTree<string>()
        tree.insert('/users/:id', 'param')
        tree.insert('/users/me', 'static')

        expect(tree.lookup('/users/me')?.handler).toBe('static')
        expect(tree.lookup('/users/42')?.handler).toBe('param')
        expect(tree.lookup('/users/42')?.params).toEqual({ id: '42' })
    })

    it('prefers params over wildcards', () => {
        const tree = new RadixTree<string>()
        tree.insert('/files/*', 'wildcard')
        tree.insert('/files/:name', 'param')

        expect(tree.lookup('/files/a')?.handler).toBe('param')
        expect(tree.lookup('/files/a/b')?.handler).toBe('wildcard')
        expect(tree.lookup('/files/a/b')?.params).toEqual({ '*': 'a/b' })
    })

    it('falls back to a wildcard when a param segment exceeds the limit and rejects malformed encoding', () => {
        const tree = new RadixTree<string>()
        tree.insert('/files/*', 'wildcard')
        tree.insert('/files/:name', 'param')

        expect(tree.lookup('/files/a')?.handler).toBe('param')
        expect(tree.lookup('/files/' + 'a'.repeat(ROUTER_LIMITS.MAX_PARAM_LENGTH + 1))?.handler).toBe('wildcard')
        expect(tree.lookup('/files/%E0%A4%A')).toBeNull()
    })

    it('normalizes trailing slashes and decodes params', () => {
        const tree = new RadixTree<string>()
        tree.insert('/', 'root')
        tree.insert('/hello/:name', 'hello')

        expect(tree.lookup('/')?.handler).toBe('root')
        expect(tree.lookup('/hello/Ada/')?.handler).toBe('hello')
        expect(tree.lookup('/hello/Ada%20Lovelace')?.params).toEqual({ name: 'Ada Lovelace' })
    })

    it('does not throw on malformed percent-encoding', () => {
        const tree = new RadixTree<string>()
        tree.insert('/u/:id', 'user')

        expect(() => tree.lookup('/u/%E0%A4%A')).not.toThrow()
        expect(tree.lookup('/u/%E0%A4%A')).toBeNull()
    })

    it('rejects param routes without a name', () => {
        const tree = new RadixTree<string>()
        tree.insert('/:', 'bad')

        expect(tree.lookup('/anything')).toBeNull()
    })

    it('enforces path depth and length limits', () => {
        const tree = new RadixTree<string>()
        tree.insert('/a', 'a')

        const tooDeep = '/' + Array.from({ length: ROUTER_LIMITS.MAX_PATH_DEPTH + 1 }, () => 'a').join('/')
        expect(tree.lookup(tooDeep)).toBeNull()
        expect(tree.lookup('/' + 'a'.repeat(ROUTER_LIMITS.MAX_PATH_LENGTH + 1))).toBeNull()
    })

    it('keeps distinct param names for routes sharing a param node', () => {
        const tree = new RadixTree<string>()
        tree.insert('/users/:id', 'user')
        tree.insert('/users/:userId/settings', 'settings')

        expect(tree.lookup('/users/42')?.handler).toBe('user')
        expect(tree.lookup('/users/42')?.params).toEqual({ id: '42' })
        expect(tree.lookup('/users/42/settings')?.handler).toBe('settings')
        expect(tree.lookup('/users/42/settings')?.params).toEqual({ userId: '42' })
    })

    it('preserves param names when routes are inserted in reverse order', () => {
        const tree = new RadixTree<string>()
        tree.insert('/users/:userId/settings', 'settings')
        tree.insert('/users/:id', 'user')

        expect(tree.lookup('/users/42/settings')?.params).toEqual({ userId: '42' })
        expect(tree.lookup('/users/42')?.params).toEqual({ id: '42' })
    })

    it('maps multiple params and wildcards in route order', () => {
        const tree = new RadixTree<string>()
        tree.insert('/org/:orgId/files/*', 'files')
        tree.insert('/org/:orgId/members/:memberId', 'member')

        expect(tree.lookup('/org/acme/files/a/b.txt')?.params).toEqual({
            orgId: 'acme',
            '*': 'a/b.txt',
        })
        expect(tree.lookup('/org/acme/members/7')?.params).toEqual({
            orgId: 'acme',
            memberId: '7',
        })
    })

    it('overwrites a duplicate route with the last handler and keeps routeCount stable', () => {
        const tree = new RadixTree<string>()
        tree.insert('/users/:id', 'first')
        const beforeRouteCount = tree.getStats().routeCount
        tree.insert('/users/:id', 'second')

        expect(tree.lookup('/users/42')?.handler).toBe('second')
        expect(tree.lookup('/users/42')?.params).toEqual({ id: '42' })
        expect(tree.getStats().routeCount).toBe(beforeRouteCount)
        expect(tree.getStats().routeCount).toBe(1)
    })

    it('normalizes routes and lookups without a leading slash', () => {
        const tree = new RadixTree<string>()
        tree.insert('users/:id', 'user')

        expect(tree.lookup('users/42')?.handler).toBe('user')
        expect(tree.lookup('users/42')?.params).toEqual({ id: '42' })
        expect(tree.lookup('/users/42')?.pattern).toBe('/users/:id')
    })

    it('matches a root wildcard at the root and nested paths', () => {
        const tree = new RadixTree<string>()
        tree.insert('/*', 'catchall')

        expect(tree.lookup('/anything')?.handler).toBe('catchall')
        expect(tree.lookup('/anything')?.params).toEqual({ '*': 'anything' })
        expect(tree.lookup('/a/b')?.params).toEqual({ '*': 'a/b' })
        expect(tree.lookup('/')?.handler).toBe('catchall')
        expect(tree.lookup('/')?.params).toEqual({ '*': '/' })
    })

    it('keeps routeCount stable for param and wildcard routes on overwrite', () => {
        const tree = new RadixTree<string>()
        tree.insert('/users/:id', 'user')
        tree.insert('/files/*', 'files')

        expect(tree.getStats().routeCount).toBe(2)
        tree.insert('/users/:id', 'user-updated')
        expect(tree.getStats().routeCount).toBe(2)
        expect(tree.lookup('/users/7')?.handler).toBe('user-updated')
        expect(tree.lookup('/files/a/b')?.handler).toBe('files')
    })

    it('applies path depth and length limits to root wildcard lookups', () => {
        const tree = new RadixTree<string>()
        tree.insert('/*', 'catchall')

        const tooDeep = '/' + Array.from({ length: ROUTER_LIMITS.MAX_PATH_DEPTH + 1 }, () => 'a').join('/')
        expect(tree.lookup(tooDeep)).toBeNull()
        expect(tree.lookup('/' + 'a'.repeat(ROUTER_LIMITS.MAX_PATH_LENGTH + 1))).toBeNull()
        expect(tree.lookup('/a/b')?.handler).toBe('catchall')
    })
})
