import { describe, expect, it } from 'vitest'
import { json, parseFormData, redirect, validationError } from '../../../src/shared/utils/form'

describe('redirect', () => {
    it('accepts relative paths', () => {
        const response = redirect('/notes')
        expect(response.status).toBe(303)
        expect(response.headers.get('location')).toBe('/notes')
        const withQuery = redirect('/notes/1?x=1#top', 307)
        expect(withQuery.status).toBe(307)
        expect(withQuery.headers.get('location')).toBe('/notes/1?x=1#top')
    })

    it('supports a custom redirect status', () => {
        const response = redirect('/done', 302)
        expect(response.status).toBe(302)
        expect(response.headers.get('location')).toBe('/done')
        expect(response.body).toBeNull()
    })

    it('rejects protocol-relative and absolute paths', () => {
        expect(() => redirect('//evil.test')).toThrow(/Unsafe redirect path/)
        expect(() => redirect('https://evil.test')).toThrow(/Unsafe redirect path/)
        expect(() => redirect('javascript:alert(1)')).toThrow(/Unsafe redirect path/)
        expect(() => redirect('relative')).toThrow(/Unsafe redirect path/)
    })

    it.each([
        '/\\evil.com',
        '/a\\b',
        '/ok\r\nX-Injected: 1',
        '/a\u0000b',
        '/a\u001fb',
        '/a\tb',
        ' /notes',
        '/notes ',
        '',
    ])('rejects unsafe redirect path %j', (target) => {
        expect(() => redirect(target)).toThrow(/Unsafe redirect path/)
    })

    it.each([200, 404, 302.5, Number.NaN, 600])('rejects non-3xx redirect status %s', (status) => {
        expect(() => redirect('/done', status)).toThrow(/Unsafe redirect status/)
    })
})

describe('json', () => {
    it('serializes data with a status and merged headers', async () => {
        const response = json({ ok: true }, {
            status: 201,
            statusText: 'Created',
            headers: { 'X-Test': 'yes' },
        })

        expect(response.status).toBe(201)
        expect(response.statusText).toBe('Created')
        expect(response.headers.get('content-type')).toBe('application/json')
        expect(response.headers.get('x-test')).toBe('yes')
        expect(await response.json()).toEqual({ ok: true })
    })

    it('defaults to 200 and allows overriding the content type', async () => {
        const response = json([1, 2], {
            headers: { 'Content-Type': 'application/vnd.api+json' },
        })

        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/vnd.api+json')
        expect(await response.json()).toEqual([1, 2])
    })

    it('defaults to 200 and JSON content type without an init argument', async () => {
        const response = json({ ok: true })
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/json')
        expect(await response.json()).toEqual({ ok: true })
    })

    it('merges Headers instances without dropping their entries', async () => {
        const response = json({ ok: true }, {
            headers: new Headers({ 'X-Trace': 'abc', 'Content-Type': 'application/problem+json' }),
        })

        expect(response.headers.get('x-trace')).toBe('abc')
        expect(response.headers.get('content-type')).toBe('application/problem+json')
        expect(await response.json()).toEqual({ ok: true })
    })
})

describe('parseFormData', () => {
    it('parses multipart form data', async () => {
        const body = [
            '--boundary',
            'Content-Disposition: form-data; name="title"',
            '',
            'Hello',
            '--boundary',
            'Content-Disposition: form-data; name="tag"',
            '',
            'a',
            '--boundary',
            'Content-Disposition: form-data; name="tag"',
            '',
            'b',
            '--boundary--',
            '',
        ].join('\r\n')
        const request = new Request('https://app.test/action', {
            method: 'POST',
            headers: { 'content-type': 'multipart/form-data; boundary=boundary' },
            body,
        })

        const formData = await parseFormData(request)
        expect(formData.get('title')).toBe('Hello')
        expect(formData.getAll('tag')).toEqual(['a', 'b'])
    })

    it('parses urlencoded form data including charset', async () => {
        const request = new Request('https://app.test/action', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
            body: 'title=Hello+World&tag=a&tag=b',
        })

        const formData = await parseFormData(request)
        expect(formData.get('title')).toBe('Hello World')
        expect(formData.getAll('tag')).toEqual(['a', 'b'])
    })

    it('rejects missing and non-form content types with a descriptive error', async () => {
        const missing = new Request('https://app.test/action', { method: 'POST' })
        const jsonRequest = new Request('https://app.test/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })

        await expect(parseFormData(missing)).rejects.toThrow(
            'expected form submission, got: no content-type'
        )
        await expect(parseFormData(jsonRequest)).rejects.toThrow(
            'expected form submission, got: application/json'
        )
    })
})

describe('validationError', () => {
    it('returns the exact failed action shape', () => {
        const errors = { email: ['Invalid email'], password: ['Too short', 'Too weak'] }
        const result = validationError(errors)

        expect(result).toEqual({ success: false, fieldErrors: errors })
        expect(Object.keys(result).sort()).toEqual(['fieldErrors', 'success'])
        expect(result.data).toBeUndefined()
        expect(result.error).toBeUndefined()
    })
})
