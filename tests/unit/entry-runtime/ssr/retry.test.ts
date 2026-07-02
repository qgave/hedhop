import { describe, expect, it } from 'vitest'
import { isRetryableRenderError } from '../../../../src/entry-runtime/ssr/retry'

const errorWithMessage = (message: string, name = 'Error'): Error => {
    const error = new Error(message)
    error.name = name
    error.stack = `${name}: ${message}`
    return error
}

describe('isRetryableRenderError', () => {
    it('rejects non-Error values and abort/timeout errors', () => {
        expect(isRetryableRenderError('client reference')).toBe(false)
        expect(isRetryableRenderError(undefined)).toBe(false)
        expect(isRetryableRenderError({ message: 'client reference' })).toBe(false)
        expect(isRetryableRenderError(errorWithMessage('client reference', 'AbortError'))).toBe(false)
        expect(isRetryableRenderError(errorWithMessage('client reference', 'TimeoutError'))).toBe(false)
    })

    it.each([
        'first render failed during cold start',
        'cold client reference',
        'missing client reference',
        'module turn pending',
        'module runner unavailable',
        'module evaluation failed',
        'failed to load module',
        'importing a module script failed',
        'dynamically imported module rejected',
        'FIRST RENDER COLD START',
    ])('classifies retryable message %s', (message) => {
        expect(isRetryableRenderError(errorWithMessage(message))).toBe(true)
    })

    it.each([
        'client reference',
        '__vite_rsc_runtime',
        'vite-rsc',
        'plugin-rsc',
        'module-runner',
    ])('classifies retryable stack marker %s', (marker) => {
        const error = new Error('generic failure')
        error.stack = `Error: generic failure\n    at ${marker} (file.js:1:1)`
        expect(isRetryableRenderError(error)).toBe(true)
    })

    it('returns false for unrelated errors without a retryable stack', () => {
        const error = new Error('component exploded')
        error.stack = 'Error: component exploded\n    at render (app.js:10:2)'
        expect(isRetryableRenderError(error)).toBe(false)
    })
})
