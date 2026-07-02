import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    abortReason,
    cancelStream,
    raceWithSignal,
    waitForModuleTurn,
} from '../../../../src/entry-runtime/ssr/stream'

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('abortReason', () => {
    it('uses the signal reason when present', () => {
        const reason = new Error('custom abort')
        const signal = AbortSignal.abort(reason)
        expect(abortReason(signal)).toBe(reason)
    })

    it('falls back to an AbortError DOMException when the reason is missing', () => {
        const reason = abortReason({ reason: undefined } as unknown as AbortSignal)
        expect(reason).toBeInstanceOf(DOMException)
        expect((reason as DOMException).name).toBe('AbortError')
    })

    it('uses the default AbortError reason from AbortController.abort()', () => {
        const controller = new AbortController()
        controller.abort()
        const reason = abortReason(controller.signal)
        expect(reason).toBeInstanceOf(DOMException)
        expect((reason as DOMException).name).toBe('AbortError')
    })
})

describe('raceWithSignal', () => {
    it('returns the original promise when no signal is provided', async () => {
        const promise = Promise.resolve('ok')
        expect(raceWithSignal(promise)).toBe(promise)
        await expect(raceWithSignal(promise)).resolves.toBe('ok')
    })

    it('rejects immediately with the abort reason when the signal is already aborted', async () => {
        const reason = new Error('already aborted')
        const signal = AbortSignal.abort(reason)
        const pending = new Promise<string>(() => {})
        await expect(raceWithSignal(pending, signal)).rejects.toBe(reason)
    })

    it('resolves with the promise value and removes the abort listener', async () => {
        const controller = new AbortController()
        const remove = vi.spyOn(controller.signal, 'removeEventListener')
        await expect(raceWithSignal(Promise.resolve(42), controller.signal)).resolves.toBe(42)
        expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    })

    it('rejects with the original promise error', async () => {
        const controller = new AbortController()
        const error = new Error('boom')
        await expect(raceWithSignal(Promise.reject(error), controller.signal)).rejects.toBe(error)
    })

    it('rejects when the signal aborts while the promise is pending', async () => {
        const controller = new AbortController()
        const reason = new Error('cancelled')
        const pending = new Promise<string>(() => {})
        const raced = raceWithSignal(pending, controller.signal)
        controller.abort(reason)
        await expect(raced).rejects.toBe(reason)
    })

    it('ignores an abort after the promise has already settled', async () => {
        const controller = new AbortController()
        await expect(raceWithSignal(Promise.resolve('done'), controller.signal)).resolves.toBe('done')
        expect(() => controller.abort()).not.toThrow()
    })
})

describe('cancelStream', () => {
    it('does nothing when the stream is undefined', () => {
        expect(() => cancelStream(undefined)).not.toThrow()
    })

    it('cancels the stream and swallows cancellation errors', async () => {
        const cancel = vi.fn(() => Promise.reject(new Error('cancel failed')))
        const stream = { cancel } as unknown as ReadableStream
        expect(() => cancelStream(stream)).not.toThrow()
        expect(cancel).toHaveBeenCalledTimes(1)
        await Promise.resolve()
    })
})

describe('waitForModuleTurn', () => {
    it('resolves on the next macrotask turn', async () => {
        vi.useFakeTimers()
        let settled = false
        const promise = waitForModuleTurn().then(() => {
            settled = true
        })
        await Promise.resolve()
        expect(settled).toBe(false)
        vi.advanceTimersByTime(0)
        await promise
        expect(settled).toBe(true)
    })
})
