import { describe, expect, it, vi } from 'vitest'
import {
    brand,
    createTypeGuard,
    moduleRef,
    routeParam,
    unbrand,
    validateEmail,
    validateSlug,
    validateUUID,
    type Email,
    type RouteParam,
    type Slug,
    type UUID,
} from '../../../src/types/branded'

describe('branded helpers', () => {
    it('normalizes module refs', () => {
        expect(moduleRef('@/pages/home')).toBe('pages/home')
        expect(moduleRef('/pages/about')).toBe('pages/about')
        expect(moduleRef('///pages/deep')).toBe('pages/deep')
        expect(moduleRef('pages/plain')).toBe('pages/plain')
    })

    it('brands, unbrands, and creates route params', () => {
        const id = brand<UUID>('123e4567-e89b-42d3-a456-426614174000')
        expect(id).toBe('123e4567-e89b-42d3-a456-426614174000')
        expect(unbrand(id)).toBe('123e4567-e89b-42d3-a456-426614174000')

        const email = brand<Email>('user@example.com')
        const slug = brand<Slug>('hello')
        expect(unbrand(email)).toBe('user@example.com')
        expect(unbrand(slug)).toBe('hello')

        const param: RouteParam<'slug'> = routeParam<'slug'>('hello')
        expect(param).toBe('hello')
        expect(unbrand(param)).toBe('hello')
    })

    it('validates branded values', () => {
        const email = 'user+tag@sub.example.com'
        expect(validateEmail('user@example.com')).toEqual({
            success: true,
            value: 'user@example.com',
        })
        expect(validateEmail(email)).toEqual({ success: true, value: email })
        expect(validateEmail('nope')).toEqual({ success: false, error: 'invalid email: nope' })
        expect(validateEmail('a@b').success).toBe(false)
        expect(validateEmail('a b@c.com').success).toBe(false)
        expect(validateEmail('a@b.').success).toBe(false)

        const uuid = '123e4567-e89b-42d3-a456-426614174000'
        expect(validateUUID(uuid)).toEqual({ success: true, value: uuid })
        expect(validateUUID(uuid.toUpperCase()).success).toBe(true)
        expect(validateUUID('not-a-uuid')).toEqual({
            success: false,
            error: 'invalid uuid: not-a-uuid',
        })
        expect(validateUUID('123e4567-e89b-62d3-a456-426614174000').success).toBe(false)
        expect(validateUUID('123e4567-e89b-42d3-c456-426614174000').success).toBe(false)

        const slug = 'hello-world-2'
        expect(validateSlug(slug)).toEqual({ success: true, value: slug })
        expect(validateSlug('hello')).toEqual({ success: true, value: 'hello' })
        expect(validateSlug('Hello')).toEqual({
            success: false,
            error: 'invalid slug: Hello',
        })
        for (const invalid of ['', '-leading', 'trailing-', 'double--dash', 'under_score', 'has space']) {
            expect(validateSlug(invalid).success).toBe(false)
        }
    })

    it('creates string type guards for string brands', () => {
        const isUUID = createTypeGuard<UUID>((value) => validateUUID(value).success)
        const valid = '123e4567-e89b-12d3-a456-426614174000'
        expect(isUUID(valid)).toBe(true)
        expect(isUUID('not-a-uuid')).toBe(false)
        expect(isUUID(123)).toBe(false)
        expect(isUUID({ value: valid })).toBe(false)
        expect(isUUID(null)).toBe(false)
    })

    it('creates custom guards that skip checks for non-strings', () => {
        const check = vi.fn((value: string) => value.startsWith('custom-'))
        const isCustomSlug = createTypeGuard<Slug>(check)
        expect(isCustomSlug('custom-value')).toBe(true)
        expect(isCustomSlug('other')).toBe(false)
        expect(check).toHaveBeenCalledTimes(2)
        expect(isCustomSlug(123)).toBe(false)
        expect(isCustomSlug(null)).toBe(false)
        expect(isCustomSlug(undefined)).toBe(false)
        expect(isCustomSlug({ value: 'custom-value' })).toBe(false)
        expect(isCustomSlug(Symbol('x'))).toBe(false)
        expect(check).toHaveBeenCalledTimes(2)
    })
})
