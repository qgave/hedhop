import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    buildHydrationErrorDetail,
    createRootErrorOptions,
    reportHydrationError,
} from '../../../../src/entry-runtime/client/hydration-errors'
import type { HydrationErrorDetail } from '../../../../src/entry-runtime/client/types'
import { readErrorDigest } from '../../../../src/shared/utils/error-digest'

const createTarget = () => {
    const events: Event[] = []
    return {
        events,
        target: {
            dispatchEvent: (event: Event) => {
                events.push(event)
                return true
            },
        } as Pick<Window, 'dispatchEvent'>,
    }
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('hydration error details', () => {
    it('redacts error details in production while preserving kind, code and digest', () => {
        const error = Object.assign(new Error('boom'), { digest: 'd'.repeat(200) })
        const detail = buildHydrationErrorDetail('recoverable', error, { componentStack: 'at Root' }, false)

        expect(detail).toEqual({
            kind: 'recoverable',
            code: 'HYDRATION_ERROR_DIGEST',
            digest: 'd'.repeat(128),
        })
    })

    it('omits non-string or empty digests', () => {
        expect(readErrorDigest({ digest: 42 })).toBeUndefined()
        expect(readErrorDigest({ digest: '' })).toBeUndefined()
        expect(readErrorDigest('not-an-object')).toBeUndefined()

        const detail = buildHydrationErrorDetail('failed', new Error('boom'), undefined, false)
        expect(detail).toEqual({ kind: 'failed', code: 'HYDRATION_ERROR' })
    })

    it('includes error metadata in development', () => {
        const error = new Error('boom')
        error.name = 'HydrationBoom'
        error.stack = 'stack-trace'
        const detail = buildHydrationErrorDetail('caught', error, { componentStack: 'at Root' }, true)

        expect(detail).toEqual({
            kind: 'caught',
            code: 'HYDRATION_ERROR',
            name: 'HydrationBoom',
            message: 'boom',
            stack: 'stack-trace',
            componentStack: 'at Root',
        })
    })

    it('describes non-Error values in development', () => {
        expect(buildHydrationErrorDetail('failed', 'plain', undefined, true)).toEqual({
            kind: 'failed',
            code: 'HYDRATION_ERROR',
            message: 'plain',
        })
        expect(buildHydrationErrorDetail('failed', { nope: true }, undefined, true)).toEqual({
            kind: 'failed',
            code: 'HYDRATION_ERROR',
            message: 'Unknown error',
        })
    })
})

describe('reportHydrationError', () => {
    it('dispatches a hedhop:hydration-error event with production-safe detail', () => {
        const { target, events } = createTarget()

        reportHydrationError('failed', new Error('boom'), undefined, { dev: false, target })

        expect(events).toHaveLength(1)
        const event = events[0] as CustomEvent<HydrationErrorDetail>
        expect(event.type).toBe('hedhop:hydration-error')
        expect(event.detail).toEqual({ kind: 'failed', code: 'HYDRATION_ERROR' })
    })

    it('logs a warning in development and swallows dispatch failures', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const target = {
            dispatchEvent: () => {
                throw new Error('dispatch failed')
            },
        } as Pick<Window, 'dispatchEvent'>
        const error = new Error('boom')

        expect(() => reportHydrationError('failed', error, { componentStack: 'at Root' }, {
            dev: true,
            target,
        })).not.toThrow()
        expect(warn).toHaveBeenCalledWith(
            '[Hedhop] Hydration failed:',
            error,
            { componentStack: 'at Root' }
        )
    })

    it('does not warn in production', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { target } = createTarget()

        reportHydrationError('caught', new Error('boom'), undefined, { dev: false, target })

        expect(warn).not.toHaveBeenCalled()
    })
})

describe('createRootErrorOptions', () => {
    it('reports recoverable, caught and uncaught errors with their kinds', () => {
        const { target, events } = createTarget()
        const options = createRootErrorOptions(false, target)
        const error = new Error('boom')

        options.onRecoverableError(error, { componentStack: 'at A' })
        options.onCaughtError(error, { componentStack: 'at B' })
        options.onUncaughtError(error, { componentStack: 'at C' })

        const details = events.map((event) => (event as CustomEvent<HydrationErrorDetail>).detail)
        expect(details).toEqual([
            { kind: 'recoverable', code: 'HYDRATION_ERROR' },
            { kind: 'caught', code: 'HYDRATION_ERROR' },
            { kind: 'uncaught', code: 'HYDRATION_ERROR' },
        ])
    })
})
