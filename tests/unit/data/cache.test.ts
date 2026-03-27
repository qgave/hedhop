import { describe, expect, it, vi } from 'vitest'
import { MemoryCache } from '../../../src/data/cache'

describe('MemoryCache', () => {
    it('expires entries by TTL', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('key', 'value', { ttl: 1 })
        expect(cache.get('key')).toBe('value')

        vi.advanceTimersByTime(1_100)
        expect(cache.get('key')).toBeUndefined()
    })

    it('invalidates by tag', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['notes'] })
        cache.set('b', 2, { tags: ['notes'] })
        cache.set('c', 3, { tags: ['other'] })

        expect(cache.invalidateTag('notes')).toBe(2)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('c')).toBe(3)
    })

    it('evicts the oldest entry when full', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('c', 3)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('b')).toBe(2)
        expect(cache.get('c')).toBe(3)
    })

    it('does not evict when overwriting an existing key at capacity', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('b', 3)
        expect(cache.get('a')).toBe(1)
        expect(cache.get('b')).toBe(3)
    })

    it('removes old tag links when overwriting a key', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['old'] })
        cache.set('a', 2, { tags: ['new'] })

        expect(cache.invalidateTag('old')).toBe(0)
        expect(cache.get('a')).toBe(2)
        expect(cache.invalidateTag('new')).toBe(1)
        expect(cache.get('a')).toBeUndefined()
    })

    it('deduplicates tags and invalidates through any linked tag', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['one', 'one', 'two'] })
        cache.set('b', 2, { tags: ['two'] })

        expect(cache.invalidateTag('one')).toBe(1)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.get('b')).toBe(2)
        expect(cache.invalidateTag('two')).toBe(1)
        expect(cache.get('b')).toBeUndefined()
        expect(cache.invalidateTag('missing')).toBe(0)
    })

    it('treats ttl as seconds and ttl 0 as no expiry', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('seconds', 'v', { ttl: 2 })
        cache.set('forever', 'v', { ttl: 0 })

        vi.advanceTimersByTime(1_500)
        expect(cache.get('seconds')).toBe('v')
        vi.advanceTimersByTime(600)
        expect(cache.get('seconds')).toBeUndefined()
        expect(cache.get('forever')).toBe('v')
    })

    it('drops tag links when an entry expires', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('a', 1, { ttl: 1, tags: ['expiring'] })

        vi.advanceTimersByTime(1_100)
        expect(cache.get('a')).toBeUndefined()
        expect(cache.invalidateTag('expiring')).toBe(0)
    })

    it('removes tag links on delete and clear', () => {
        const cache = new MemoryCache()
        cache.set('a', 1, { tags: ['shared'] })
        expect(cache.delete('a')).toBe(true)
        expect(cache.delete('a')).toBe(false)
        expect(cache.invalidateTag('shared')).toBe(0)

        cache.set('b', 2, { tags: ['shared'] })
        cache.clear()
        expect(cache.get('b')).toBeUndefined()
        expect(cache.invalidateTag('shared')).toBe(0)
    })

    it('evicts entries in insertion order and refreshes an overwritten key', () => {
        const cache = new MemoryCache(2)
        cache.set('a', 1)
        cache.set('b', 2)
        cache.set('a', 3)
        cache.set('c', 4)

        expect(cache.get('a')).toBe(3)
        expect(cache.get('b')).toBeUndefined()
        expect(cache.get('c')).toBe(4)
    })

    it('tracks stored undefined values with has()', () => {
        const cache = new MemoryCache()
        cache.set('missing', undefined)
        expect(cache.has('missing')).toBe(true)
        expect(cache.get('missing')).toBeUndefined()
        expect(cache.delete('missing')).toBe(true)
        expect(cache.has('missing')).toBe(false)
    })

    it('expires exactly one millisecond after the TTL boundary', () => {
        vi.useFakeTimers()
        const cache = new MemoryCache()
        cache.set('key', 'value', { ttl: 1 })
        vi.advanceTimersByTime(1000)
        expect(cache.has('key')).toBe(true)
        expect(cache.get('key')).toBe('value')
        vi.advanceTimersByTime(1)
        expect(cache.has('key')).toBe(false)
        expect(cache.get('key')).toBeUndefined()
    })
})

