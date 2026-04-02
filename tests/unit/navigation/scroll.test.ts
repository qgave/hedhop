import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ScrollModule = typeof import('../../../src/navigation/scroll')

interface HarnessOptions {
    reducedMotion?: boolean
    scrollY?: number
}

const createHarness = (options: HarnessOptions = {}) => {
    const storage = new Map<string, string>()
    const scrollTo = vi.fn()
    const matchMedia = vi.fn(() => ({ matches: options.reducedMotion ?? false }))
    const windowLike = {
        scrollY: options.scrollY ?? 0,
        scrollTo,
        matchMedia,
    }
    const sessionStorageLike = {
        getItem: vi.fn((key: string) => storage.get(key) ?? null),
        setItem: vi.fn((key: string, value: string) => {
            storage.set(key, value)
        }),
    }
    vi.stubGlobal('window', windowLike)
    vi.stubGlobal('sessionStorage', sessionStorageLike)
    return { storage, scrollTo, matchMedia, windowLike, sessionStorageLike }
}

const stubAnimationFrames = () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.push(callback)
        return frames.length
    })
    return frames
}

let scroll: ScrollModule

beforeEach(async () => {
    vi.resetModules()
    scroll = await import('../../../src/navigation/scroll')
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('scroll memory', () => {
    it('saves scroll positions to memory and sessionStorage', () => {
        const harness = createHarness({ scrollY: 240 })
        scroll.saveScroll('/saved')

        expect(harness.storage.get('hedhop:scroll:/saved')).toBe('240')
        expect(scroll.readScroll('/saved')).toBe(240)
    })

    it('reads from sessionStorage when memory has no entry', () => {
        const harness = createHarness()
        harness.storage.set('hedhop:scroll:/stored', '75')
        expect(scroll.readScroll('/stored')).toBe(75)
    })

    it('prefers memory over sessionStorage', () => {
        const harness = createHarness({ scrollY: 10 })
        scroll.saveScroll('/memory')
        harness.storage.set('hedhop:scroll:/memory', '999')
        expect(scroll.readScroll('/memory')).toBe(10)
    })

    it('does not leak saved scroll memory across tests', () => {
        const harness = createHarness()
        harness.storage.set('hedhop:scroll:/saved', '42')
        expect(scroll.readScroll('/saved')).toBe(42)
    })

    it('ignores sessionStorage failures', () => {
        createHarness()
        vi.stubGlobal('sessionStorage', {
            getItem: vi.fn(() => {
                throw new Error('storage blocked')
            }),
            setItem: vi.fn(() => {
                throw new Error('storage blocked')
            }),
        })

        expect(() => scroll.saveScroll('/blocked')).not.toThrow()
        expect(scroll.readScroll('/read-blocked')).toBe(0)
    })
})

describe('prefersReducedMotion', () => {
    it('returns false when matchMedia is unavailable or throws', () => {
        vi.stubGlobal('window', { scrollTo: vi.fn() })
        expect(scroll.prefersReducedMotion()).toBe(false)

        vi.stubGlobal('window', {
            matchMedia: vi.fn(() => {
                throw new Error('unsupported')
            }),
        })
        expect(scroll.prefersReducedMotion()).toBe(false)
    })

    it('reflects the reduced-motion media query', () => {
        createHarness({ reducedMotion: true })
        expect(scroll.prefersReducedMotion()).toBe(true)
    })
})

describe('scroll restoration', () => {
    it('restores immediately when requested', () => {
        const harness = createHarness()
        harness.storage.set('hedhop:scroll:/restore', '320')
        scroll.restoreScroll('/restore', true)
        expect(harness.scrollTo).toHaveBeenCalledWith(0, 320)
    })

    it('uses instant scrolling under reduced motion', () => {
        const harness = createHarness({ reducedMotion: true })
        harness.storage.set('hedhop:scroll:/reduced', '120')
        scroll.restoreScroll('/reduced', true)
        expect(harness.scrollTo).toHaveBeenCalledWith({ top: 120, left: 0, behavior: 'instant' })
    })

    it('restores on the next animation frame by default', () => {
        const harness = createHarness()
        const frames = stubAnimationFrames()
        harness.storage.set('hedhop:scroll:/frame', '50')

        scroll.restoreScroll('/frame')
        expect(harness.scrollTo).not.toHaveBeenCalled()
        expect(frames).toHaveLength(1)

        frames[0](0)
        expect(harness.scrollTo).toHaveBeenCalledWith(0, 50)
    })

    it('scrolls to top with and without reduced motion', () => {
        const harness = createHarness()
        scroll.scrollWindowToTop()
        expect(harness.scrollTo).toHaveBeenLastCalledWith(0, 0)

        const reduced = createHarness({ reducedMotion: true })
        scroll.scrollWindowToTop()
        expect(reduced.scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' })
    })
})

describe('scrollToHash', () => {
    it('scrolls the hash target into view after a frame using getElementById', () => {
        const scrollIntoView = vi.fn()
        const getElementById = vi.fn((id: string) =>
            id === 'section' ? { scrollIntoView } : null
        )
        vi.stubGlobal('document', { getElementById })
        createHarness({ reducedMotion: false })
        const frames = stubAnimationFrames()

        scroll.scrollToHash('#section')
        expect(getElementById).not.toHaveBeenCalled()
        frames[0](0)
        expect(getElementById).toHaveBeenCalledWith('section')
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
    })

    it('uses instant behavior under reduced motion', () => {
        const scrollIntoView = vi.fn()
        vi.stubGlobal('document', {
            getElementById: vi.fn(() => ({ scrollIntoView })),
        })
        createHarness({ reducedMotion: true })
        const frames = stubAnimationFrames()

        scroll.scrollToHash('#section')
        frames[0](0)
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' })
    })

    it('supports non-CSS-selector ids and ignores empty hashes', () => {
        const getElementById = vi.fn((id: string) => (id === 'a:b' ? { scrollIntoView: vi.fn() } : null))
        vi.stubGlobal('document', { getElementById })
        createHarness()
        const frames = stubAnimationFrames()

        scroll.scrollToHash('#a%3Ab')
        frames[0](0)
        expect(getElementById).toHaveBeenCalledWith('a:b')
        scroll.scrollToHash('#')
        expect(frames).toHaveLength(1)
    })
})
