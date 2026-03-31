import { describe, expect, it, vi } from 'vitest'
import { getCurrentParams, setCurrentParams, subscribeParams } from '../../../src/navigation/params'

describe('navigation params store', () => {
    it('returns the current params', () => {
        setCurrentParams({ id: 'note-1' })
        expect(getCurrentParams()).toEqual({ id: 'note-1' })
    })

    it('notifies subscribers and stops after unsubscribe', () => {
        const listener = vi.fn()
        const unsubscribe = subscribeParams(listener)

        setCurrentParams({ id: 'note-2' })
        expect(listener).toHaveBeenCalledTimes(1)

        unsubscribe()
        setCurrentParams({ id: 'note-3' })
        expect(listener).toHaveBeenCalledTimes(1)
    })
})
