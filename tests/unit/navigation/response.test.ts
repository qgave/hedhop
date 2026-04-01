import { beforeEach, describe, expect, it } from 'vitest'
import { getCurrentParams, setCurrentParams } from '../../../src/navigation/params'
import { applyResponseMetadata, parseHeaderJson, parseResponseMetadata } from '../../../src/navigation/response'

const fakeResponse = (paramsHeader: string | null): Response => ({
    headers: {
        get: (name: string) => name === 'X-Hedhop-Params' ? paramsHeader : null,
    },
} as Response)

beforeEach(() => {
    setCurrentParams({})
})

describe('parseHeaderJson', () => {
    it('parses plain JSON', () => {
        expect(parseHeaderJson<{ id: string }>('{"id":"note-1"}')).toEqual({ id: 'note-1' })
    })

    it('falls back to URI-decoded JSON', () => {
        const raw = encodeURIComponent(JSON.stringify({ id: 'note-2' }))
        expect(parseHeaderJson<{ id: string }>(raw)).toEqual({ id: 'note-2' })
    })

    it('throws when neither form is valid JSON', () => {
        expect(() => parseHeaderJson('not-json')).toThrow()
    })
})

describe('parseResponseMetadata', () => {
    it('parses params without mutating the params store', () => {
        setCurrentParams({ stale: 'value' })
        expect(parseResponseMetadata(fakeResponse(JSON.stringify({ id: 'note-1' })))).toEqual({
            params: { id: 'note-1' },
        })
        expect(getCurrentParams()).toEqual({ stale: 'value' })
    })

    it('returns empty params when the header is missing', () => {
        expect(parseResponseMetadata(fakeResponse(null))).toEqual({ params: {} })
    })

    it('returns null when the header is malformed', () => {
        expect(parseResponseMetadata(fakeResponse('%E0%A4%A'))).toBeNull()
    })
})

describe('applyResponseMetadata', () => {
    it('sets params from the response header', () => {
        applyResponseMetadata(fakeResponse(JSON.stringify({ id: 'note-1' })))
        expect(getCurrentParams()).toEqual({ id: 'note-1' })
    })

    it('sets params from a URI-encoded header', () => {
        const raw = encodeURIComponent(JSON.stringify({ id: 'note-2' }))
        applyResponseMetadata(fakeResponse(raw))
        expect(getCurrentParams()).toEqual({ id: 'note-2' })
    })

    it('clears params when the header is missing', () => {
        setCurrentParams({ id: 'stale' })
        applyResponseMetadata(fakeResponse(null))
        expect(getCurrentParams()).toEqual({})
    })

    it('keeps previous params when the header is malformed', () => {
        setCurrentParams({ id: 'keep' })
        applyResponseMetadata(fakeResponse('%E0%A4%A'))
        expect(getCurrentParams()).toEqual({ id: 'keep' })
    })
})
