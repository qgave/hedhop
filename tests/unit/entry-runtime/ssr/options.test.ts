import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    DEFAULT_SSR_TIMEOUT_MS,
    createRenderSignal,
} from '../../../../src/entry-runtime/ssr/options'

afterEach(() => {
    vi.restoreAllMocks()
})

describe('createRenderSignal', () => {
    it('uses the default timeout when none is provided', () => {
        const timeoutController = new AbortController()
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
        const signal = createRenderSignal({})
        expect(DEFAULT_SSR_TIMEOUT_MS).toBe(15000)
        expect(timeout).toHaveBeenCalledWith(15000)
        expect(signal).toBe(timeoutController.signal)
    })

    it('uses the configured timeout and preserves zero', () => {
        const timeoutController = new AbortController()
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
        createRenderSignal({ timeoutMs: 2500 })
        createRenderSignal({ timeoutMs: 0 })
        expect(timeout).toHaveBeenNthCalledWith(1, 2500)
        expect(timeout).toHaveBeenNthCalledWith(2, 0)
    })

    it('combines the caller signal with the timeout signal via AbortSignal.any', () => {
        const timeoutController = new AbortController()
        vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
        const any = vi.spyOn(AbortSignal, 'any')
        const caller = new AbortController()
        const signal = createRenderSignal({ signal: caller.signal })
        expect(any).toHaveBeenCalledWith([caller.signal, timeoutController.signal])
        expect(signal.aborted).toBe(false)
        const reason = new Error('caller aborted')
        caller.abort(reason)
        expect(signal.aborted).toBe(true)
        expect(signal.reason).toBe(reason)
    })
})
