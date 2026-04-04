import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusRouteTarget, scheduleRouteFocus } from '../../../src/navigation/focus'

const createTarget = (options: { tabIndex?: string; focusThrowsWithOptions?: boolean } = {}) => {
    const attributes = new Map<string, string>()
    if (options.tabIndex !== undefined) attributes.set('tabindex', options.tabIndex)
    const focus = vi.fn((...args: unknown[]) => {
        if (options.focusThrowsWithOptions && args.length > 0) throw new Error('options unsupported')
    })
    return {
        attributes,
        focus,
        hasAttribute: (name: string) => attributes.has(name),
        setAttribute: (name: string, value: string) => {
            attributes.set(name, value)
        },
    }
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('focusRouteTarget', () => {
    it('does nothing without a document', () => {
        vi.stubGlobal('document', undefined)
        expect(() => focusRouteTarget()).not.toThrow()
    })

    it('focuses main and adds tabindex when missing', () => {
        const target = createTarget()
        vi.stubGlobal('document', {
            querySelector: vi.fn((selector: string) => selector.startsWith('main') ? target : null),
            getElementById: vi.fn(() => null),
        })

        focusRouteTarget()
        expect(target.attributes.get('tabindex')).toBe('-1')
        expect(target.focus).toHaveBeenCalledWith({ preventScroll: true })
    })

    it('preserves an existing tabindex and falls back to the h1', () => {
        const heading = createTarget({ tabIndex: '0' })
        vi.stubGlobal('document', {
            querySelector: vi.fn((selector: string) => selector.startsWith('h1') ? heading : null),
            getElementById: vi.fn(() => null),
        })

        focusRouteTarget()
        expect(heading.attributes.get('tabindex')).toBe('0')
        expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true })
    })

    it('falls back to eidra and retries focus without options', () => {
        const appRoot = createTarget({ focusThrowsWithOptions: true })
        vi.stubGlobal('document', {
            querySelector: vi.fn(() => null),
            getElementById: vi.fn((id: string) => id === 'eidra' ? appRoot : null),
        })

        focusRouteTarget()
        expect(appRoot.attributes.get('tabindex')).toBe('-1')
        expect(appRoot.focus.mock.calls).toEqual([[{ preventScroll: true }], []])
    })

    it('returns quietly when no target exists', () => {
        vi.stubGlobal('document', {
            querySelector: vi.fn(() => null),
            getElementById: vi.fn(() => null),
        })
        expect(() => focusRouteTarget()).not.toThrow()
    })
})

describe('scheduleRouteFocus', () => {
    it('does nothing without a document', () => {
        vi.stubGlobal('document', undefined)
        expect(() => scheduleRouteFocus()).not.toThrow()
    })

    it('retries focus when the first frame falls back to body', () => {
        const target = createTarget()
        const documentLike = {
            body: { tagName: 'BODY' },
            activeElement: null as unknown,
            querySelector: vi.fn(() => target),
            getElementById: vi.fn(() => null),
        }
        documentLike.activeElement = documentLike.body
        vi.stubGlobal('document', documentLike)

        const frames: FrameRequestCallback[] = []
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback)
            return frames.length
        })

        scheduleRouteFocus()
        expect(frames).toHaveLength(1)
        frames.shift()?.(0)
        expect(target.focus).toHaveBeenCalledTimes(1)

        frames.shift()?.(0)
        expect(target.focus).toHaveBeenCalledTimes(2)
    })

    it('keeps focus when the first frame succeeds', () => {
        const target = createTarget()
        const documentLike = {
            body: { tagName: 'BODY' },
            activeElement: null as unknown,
            querySelector: vi.fn(() => target),
            getElementById: vi.fn(() => null),
        }
        vi.stubGlobal('document', documentLike)

        const frames: FrameRequestCallback[] = []
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback)
            return frames.length
        })

        scheduleRouteFocus()
        frames.shift()?.(0)
        documentLike.activeElement = target
        frames.shift()?.(0)
        expect(target.focus).toHaveBeenCalledTimes(1)
    })
})
