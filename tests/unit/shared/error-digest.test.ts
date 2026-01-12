import { describe, expect, it } from 'vitest'
import { readErrorDigest } from '../../../src/shared/utils/error-digest'

describe('readErrorDigest', () => {
    it('reads and truncates string digests', () => {
        expect(readErrorDigest({ digest: 'abc' })).toBe('abc')
        expect(readErrorDigest({ digest: 'd'.repeat(200) })).toHaveLength(128)
    })

    it('ignores missing, empty, or non-string digests and non-objects', () => {
        expect(readErrorDigest(null)).toBeUndefined()
        expect(readErrorDigest('digest')).toBeUndefined()
        expect(readErrorDigest({})).toBeUndefined()
        expect(readErrorDigest({ digest: 42 })).toBeUndefined()
        expect(readErrorDigest({ digest: '' })).toBeUndefined()
    })
})
